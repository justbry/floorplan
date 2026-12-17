// "Public on purpose": a comment above an endpoint says it is open by design. Health then leaves it out of the
// open list, keeps the reason, and says how many it skipped. A near miss must still be flagged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeProject, scanAndBuild, readGraph, openEndpoints, cleanup } from './helpers.mjs';

const ARCH = { project: { name: 'Site', summary: 'A sample site.' }, nodes: [{ id: 'site', label: 'Site', kind: 'service', summary: 'The site.', paths: ['**'] }] };
const route = (p) => `src/app/${p}/route.ts`;
const WRITE = (head = '') => `import { db } from '@/lib/db';\n${head}export async function POST(req: Request) { return Response.json(await db.vote.create(await req.json())); }\n`;
const GUARDED = {
  'package.json': '{"name":"site","dependencies":{"next":"15"}}',
  'tsconfig.json': '{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*"]}}}',
  [route('api/account')]: `import { getServerSession } from 'next-auth';\nexport async function GET() { const s = await getServerSession(); return Response.json(s); }\n`,
};

function build(files) {
  const root = makeProject({ ...GUARDED, ...files }, { arch: ARCH });
  try { scanAndBuild(root); return readGraph(root); } finally { cleanup(root); }
}

test('a comment above the route marks it public on purpose, with its reason', () => {
  const g = build({
    [route('api/survey')]: WRITE('// Public: anyone can answer the survey, nothing private is read.\n'),
    [route('api/gift')]: WRITE('/**\n * @public the gift code is the capability\n */\n'),
    [route('api/vote')]: WRITE(),
  });
  assert.deepEqual(openEndpoints(g), ['POST /api/vote']);
  const marked = g.health.publicOnPurpose;
  assert.equal(marked.length, 2);
  assert.ok(marked.some((m) => /anyone can answer the survey/.test(m.why)));
  assert.ok(marked.some((m) => /gift code is the capability/.test(m.why)));
  assert.match(g.health.checked.find((c) => c.label === 'Endpoint sign-in').text, /2 marked public on purpose/);
});

test('a comment that only mentions the word public is not a mark', () => {
  const g = build({
    [route('api/vote')]: WRITE('// TODO make the public profile page faster\n'),
    [route('api/poll')]: WRITE('// publicly visible data lives elsewhere\n'),
  });
  assert.deepEqual(openEndpoints(g).sort(), ['POST /api/poll', 'POST /api/vote']);
  assert.equal(g.health.publicOnPurpose, undefined);
});

test('a mark does not carry to the next route down the file', () => {
  const src = `import { db } from '@/lib/db';\n// Public: read-only list\nexport async function GET() { return Response.json(await db.vote.findMany()); }\n\nexport async function POST(req: Request) { return Response.json(await db.vote.create(await req.json())); }\n`;
  const g = build({ [route('api/vote')]: src });
  assert.deepEqual(openEndpoints(g), ['POST /api/vote']);
});
