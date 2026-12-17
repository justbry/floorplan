// Alchemy: alchemy.run.ts's resources and the bindings it gives the Worker (read as outside services of a
// SvelteKit app that has no wrangler config), and @alchemy.run/domain models: aggregates, commands with their
// events and rejections, views, APIs and the rules they state, in the scan, the summary and graph.json.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SKILL, lib, makeProject, run, readJson, readGraph, cleanup } from './helpers.mjs';

const { alchemyStack, domainModel } = await lib('alchemy.mjs');

const STACK = [
  `import * as Alchemy from 'alchemy'`,
  `import * as Cloudflare from '@alchemy.run/cloudflare'`,
  `import * as Effect from 'effect/Effect'`,
  `const ZONE = { zone: 'example.test', host: 'app.example.test' }`,
  `export default Alchemy.Stack('notes', { providers: Cloudflare.providers() }, Effect.gen(function* () {`,
  `  const stage = yield* Alchemy.Stage`,
  `  // const old = yield* Cloudflare.R2.Bucket('Old')`,
  `  const files = yield* Cloudflare.R2.Bucket('Files', { forceDestroy: stage !== 'prod' })`,
  `  const maybeDb = stage === 'prod' ? yield* Cloudflare.D1.Database('Notes', { migrations: 'migrations' }) : undefined`,
  `  const unused = yield* Cloudflare.D1.Database('Unused')`,
  `  yield* Cloudflare.Website.StaticSite('Site', {`,
  `    main: 'build/_worker.js',`,
  `    env: {`,
  `      FILES: files,`,
  `      ...(maybeDb ? { NOTES: maybeDb } : {}),`,
  `      HOOKS: Cloudflare.DurableObject('Hooks'),`,
  `      CACHE: Cloudflare.KV.Namespace.lookup({ namespaceId: 'abc' }),`,
  `      STAGE: stage,`,
  `    },`,
  `  })`,
  `  const zone = Cloudflare.Zone.Zone.lookup({ name: ZONE.zone })`,
  `  yield* Cloudflare.Workers.WorkerRoute('Route', { zoneId: zone.zoneId, pattern: 'app.example.test/*' })`,
  `}))`,
].join('\n');

const files = {
  'package.json': JSON.stringify({ devDependencies: { '@sveltejs/kit': '^2.0.0', alchemy: '2.0.0' } }),
  'alchemy.run.ts': STACK,
  'src/routes/api/files/+server.ts': `export const GET = async ({ platform }) => new Response(await platform.env.FILES.get('k'));`,
  'src/routes/api/notes/+server.ts': `export const GET = async ({ platform }) => Response.json((await platform.env.NOTES.prepare('select 1').all()).results);\nexport const POST = async ({ platform }) => { const id = platform.env.HOOKS.idFromName('x'); return new Response(String(id)); };`,
  'src/domain/Notes.model.ts': [
    `import * as Domain from "@alchemy.run/domain";`,
    `import { Note } from "./Note.aggregate.ts";`,
    `import { NoteList } from "./NoteList.view.ts";`,
    `/** The rules for notes. */`,
    `export class Notes extends Domain.Model("Notes", { aggregates: [Note], views: [NoteList], sometimes: { ANoteCanBeArchived: (n) => true } }, { description: "Notes bounded context" }) {}`,
  ].join('\n'),
  'src/domain/Note.aggregate.ts': [
    `import * as Domain from "@alchemy.run/domain";`,
    `import { AddNote, NoteAdded } from "./AddNote.command.ts";`,
    `import { ArchiveNote } from "./ArchiveNote.command.ts";`,
    `export class Note extends Domain.Aggregate("Note", {`,
    `  id: NoteId,`,
    `  commands: [AddNote, ArchiveNote],`,
    `  invariants: { TitleIsNeverEmpty: (n) => n.title !== "" },`,
    `  transitions: { ArchivedStaysArchived: ({ before, after }) => true },`,
    `  decide: {`,
    `    AddNote: (s, cmd) => [new NoteAdded({ title: cmd.title })],`,
    `    ArchiveNote: (s) => [],`,
    `  },`,
    `}) {}`,
  ].join('\n'),
  'src/domain/AddNote.command.ts': [
    `import * as Domain from "@alchemy.run/domain";`,
    `import { TitleTaken } from "./TitleTaken.rejection.ts";`,
    `export class NoteAdded extends Domain.Event("NoteAdded", {}) {}`,
    `/** Adds a note to the list. */`,
    `export class AddNote extends Domain.Command("AddNote", { input: { noteId: NoteId, title: Schema.String }, events: [NoteAdded], rejects: [TitleTaken] }) {}`,
  ].join('\n'),
  'src/domain/ArchiveNote.command.ts': `import * as Domain from "@alchemy.run/domain";\nexport class NoteArchived extends Domain.Event("NoteArchived", {}) {}\nexport class ArchiveNote extends Domain.Command("ArchiveNote", { input: { noteId: NoteId }, events: [NoteArchived] }) {}`,
  'src/domain/TitleTaken.rejection.ts': `import * as Domain from "@alchemy.run/domain";\nexport class TitleTaken extends Domain.Rejection("TitleTaken") {}`,
  'src/domain/NoteList.view.ts': `import * as Domain from "@alchemy.run/domain";\nimport { Note } from "./Note.aggregate.ts";\nexport class NoteList extends Domain.View("NoteList", { from: [Note], key: Note, state: Schema.Struct({ n: Schema.Number }), initial: { n: 0 }, version: 1, evolve: { NoteAdded: (v) => ({ n: v.n + 1 }) } }) {}`,
  'src/domain/Notes.api.ts': `import * as Domain from "@alchemy.run/domain";\nimport { Notes } from "./Notes.model.ts";\nexport class NotesApi extends Domain.Api("NotesApi", { model: Notes, commands: ["AddNote"] }) {}`,
  // look-alikes: a class named Domain.* from somewhere else, and a file that never imports the package
  'src/other/Fake.ts': `import * as Domain from "./domain";\nexport class Fake extends Domain.Model("Fake", {}) {}`,
};

let root, scan, graph;
before(() => {
  root = makeProject(files, { arch: {
    project: { name: 'notes', summary: 'Test.' },
    nodes: [
      { id: 'app', label: 'App', kind: 'service', summary: 'The app.', paths: ['src/**'] },
      { id: 'cloudflare', label: 'Cloudflare', kind: 'external', summary: 'Where data is kept.', packages: ['cloudflare:*'] },
    ],
  } });
  run('scan.mjs', root);
  run('build.mjs', root, '--no-claude-md');
  scan = readJson(path.join(root, 'floorplan', '.cache', 'scan.json'));
  graph = readGraph(root);
});
after(() => cleanup(root));

test('a stack\'s resources, with the ones in comments and the Worker\'s own settings left out', () => {
  const s = alchemyStack(STACK);
  assert.deepEqual(s.resources.map((r) => `${r.kind} ${r.name}`.trim()), [
    'R2.Bucket Files', 'D1.Database Notes', 'D1.Database Unused', 'Website.StaticSite Site', 'DurableObject Hooks', 'KV.Namespace', 'Zone.Zone zone', 'Workers.WorkerRoute Route',
  ]);
  assert.deepEqual(s.hosts.sort(), ['app.example.test', 'example.test']);
});

test('what the stack binds to the Worker, by name: variables, a conditional spread, inline resources and lookups; plain settings are not bindings', () => {
  const b = Object.fromEntries(alchemyStack(STACK).bindings.map((x) => [x.name, x.kind]));
  assert.deepEqual(b, { FILES: 'R2', NOTES: 'D1', HOOKS: 'DO', CACHE: 'KV' });
});

test('bindings code reads from platform.env are outside services of the app, even with no wrangler config; one nothing reads is left out', () => {
  assert.deepEqual(scan.externals.filter((e) => e.eco === 'cloudflare').map((e) => e.name).sort(), ['D1.NOTES', 'DO.HOOKS', 'R2.FILES']);
  const summary = run('scan.mjs', root);
  assert.match(summary, /ALCHEMY +alchemy\.run\.ts: 8 resource\(s\)/);
  assert.match(summary, /4 bound to the Worker \(R2\.FILES, D1\.NOTES, DO\.HOOKS, KV\.CACHE\)/);
  assert.ok(graph.links.some((l) => l.b === 'n:cloudflare' && l.a === 'f:src/routes/api/files/+server.ts'));
  assert.equal(scan.infra.alchemy[0].file, 'alchemy.run.ts');
  assert.equal(graph.infra.alchemy[0].bindings.length, 4);
  // the files that read each binding, for the infrastructure board
  const b = Object.fromEntries(graph.infra.alchemy[0].bindings.map((x) => [x.name, x.files]));
  assert.deepEqual(b, { FILES: ['src/routes/api/files/+server.ts'], NOTES: ['src/routes/api/notes/+server.ts'], HOOKS: ['src/routes/api/notes/+server.ts'], CACHE: undefined });
});

test('alchemy.run.ts is a deploy entry point', () => {
  assert.match(run('scan.mjs', root), /ENTRYPOINT \/ DEPLOY CANDIDATES[\s\S]*alchemy\.run\.ts/);
});

test('a domain model: its aggregate, commands with their events and rejections, view and API, and the rules stated', () => {
  const d = graph.domain;
  const kinds = Object.fromEntries(d.elements.map((e) => [e.name, e.kind]));
  assert.deepEqual(kinds, {
    Notes: 'Model', Note: 'Aggregate', AddNote: 'Command', NoteAdded: 'Event', ArchiveNote: 'Command', NoteArchived: 'Event',
    TitleTaken: 'Rejection', NoteList: 'View', NotesApi: 'Api',
  });
  const el = (n) => d.elements.find((e) => e.name === n);
  assert.deepEqual(el('Notes').rels, [['aggregates', 'Note'], ['views', 'NoteList']]);
  assert.deepEqual(el('Note').rels, [['commands', 'AddNote'], ['commands', 'ArchiveNote']]);
  assert.deepEqual(el('AddNote').rels, [['events', 'NoteAdded'], ['rejects', 'TitleTaken']]);
  assert.deepEqual(el('AddNote').fields, ['noteId', 'title']);
  assert.deepEqual(el('NoteList').rels, [['from', 'Note'], ['key', 'Note']]);
  assert.deepEqual(el('NotesApi').rels, [['model', 'Notes'], ['commands', 'AddNote']]);
  assert.deepEqual(el('Note').rules.filter((r) => r.kind !== 'decides').map((r) => `${r.kind} ${r.name}`), ['invariant TitleIsNeverEmpty', 'transition ArchivedStaysArchived']);
  assert.deepEqual(el('Notes').rules, [{ kind: 'sometimes', name: 'ANoteCanBeArchived' }]);
  assert.equal(el('AddNote').doc, 'Adds a note to the list.');
  assert.equal(el('Notes').doc, 'The rules for notes.');
  assert.deepEqual(d.models[0].members.sort(), ['AddNote', 'ArchiveNote', 'Note', 'NoteAdded', 'NoteArchived', 'NoteList', 'NotesApi', 'TitleTaken']);
});

test('a class of that shape from a file that never imports @alchemy.run/domain is not a domain declaration', () => {
  assert.ok(!graph.domain.elements.some((e) => e.name === 'Fake'));
  assert.deepEqual(domainModel([{ path: 'a.ts', category: 'code', lang: 'typescript' }], () => 'export class A {}').elements, []);
});

test('the scan says what the model holds', () => {
  assert.match(run('scan.mjs', root), /DOMAIN MODEL +Notes \(src\/domain\/Notes\.model\.ts\): 1 aggregate\(s\), 2 command\(s\), 2 event\(s\), 1 rejection\(s\), 1 view\(s\), 0 polic\(ies\), 1 API\(s\); 3 stated rule\(s\)/);
});

test('a project with neither leaves scan.json and graph.json without them', () => {
  const plain = makeProject({ 'a.ts': 'export const a = 1;' }, { arch: { project: { name: 'p', summary: 'p' }, nodes: [{ id: 'a', label: 'A', kind: 'service', summary: 'a', paths: ['**'] }] } });
  try {
    run('scan.mjs', plain);
    run('build.mjs', plain, '--no-claude-md');
    assert.ok(!('domain' in readJson(path.join(plain, 'floorplan', '.cache', 'scan.json'))));
    assert.ok(!('infra' in readGraph(plain)) && !('domain' in readGraph(plain)));
  } finally { cleanup(plain); }
});

test('the viewer carries the domain and infrastructure boards, and only a page whose graph has that data shows their buttons', () => {
  const html = fs.readFileSync(path.join(root, 'floorplan', 'index.html'), 'utf8');
  assert.match(html, /ui\/35-domain\.js/);
  assert.match(html, /editorUrl, *\n?/);
  const ui = fs.readFileSync(path.join(SKILL, 'assets', 'ui', '35-domain.js'), 'utf8');
  assert.match(ui, /if \(!elements\.length && !stacks\.length\) return;/);
  assert.match(ui, /if \(elements\.length\) \{[\s\S]*btn-domain/);
  assert.match(ui, /if \(stacks\.length\) \{[\s\S]*btn-infra/);
});
