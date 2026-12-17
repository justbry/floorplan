// SvelteKit: endpoints from +server, +page.server and +layout.server files (parameters, groups, optional and
// rest segments), $lib, $app/*, $env/* and the alias setting of svelte.config.js as imports, Screens with the
// layout around them, requests (fetch, forms, a page's own load and actions) matched to endpoints, Health
// reading hooks.server.ts, event.locals, helpers and signatures, and Cloudflare bindings read from platform.env.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO, lib, makeProject, run, readJson, readGraph, routeKeys, openEndpoints, cleanup } from './helpers.mjs';

const { extract } = await lib('extract.mjs');
const { svelteKitPaths, svelteKitFile } = await lib('sveltekit.mjs');

const at = () => 1;
const routesOf = (file, src) => extract(src, 'typescript', file).routes.map((r) => `${r.method} ${r.path}`);

let root, graph, scan;
before(() => {
  root = makeProject({}, { arch: {
    project: { name: 'notes-app', summary: 'Test fixture.' },
    nodes: [
      { id: 'web', label: 'Screens', kind: 'ui', summary: 'The screens.', paths: ['src/routes/**', 'src/components/**', 'src/lib/components/**'] },
      { id: 'server', label: 'Server code', kind: 'service', summary: 'Server code.', paths: ['src/lib/server/**', 'src/hooks.server.ts'] },
      { id: 'cloudflare', label: 'Cloudflare', kind: 'external', summary: 'Where data is kept.', packages: ['cloudflare:*'] },
    ],
  } });
  fs.cpSync(path.join(REPO, 'tests', 'fixtures', 'sveltekit-app'), root, { recursive: true });
  run('scan.mjs', root);
  run('build.mjs', root, '--no-claude-md');
  graph = readGraph(root);
  scan = readJson(path.join(root, 'floorplan', '.cache', 'scan.json'));
});
after(() => cleanup(root));

test('a route folder becomes an address: groups dropped, matchers dropped, optional parameters give both addresses', () => {
  assert.deepEqual(svelteKitPaths(['api', 'users', '[id]']), ['/api/users/[id]']);
  assert.deepEqual(svelteKitPaths(['(app)', 'dashboard']), ['/dashboard']);
  assert.deepEqual(svelteKitPaths(['blog', '[slug=slug]']), ['/blog/[slug]']);
  assert.deepEqual(svelteKitPaths(['docs', '[...rest]']), ['/docs/[...rest]']);
  assert.deepEqual(svelteKitPaths(['docs', '[...rest=path]']), ['/docs/[...rest]']);
  assert.deepEqual(svelteKitPaths(['feed', '[[format]]']).sort(), ['/feed', '/feed/[format]']);
  assert.deepEqual(svelteKitPaths([]), ['/']);
});

test('only SvelteKit\'s own route files count, and only under a routes folder', () => {
  assert.equal(svelteKitFile('src/routes/api/x/+server.ts').name, 'server');
  assert.equal(svelteKitFile('src/routes/+page@(app).svelte').reset, '(app)');
  assert.equal(svelteKitFile('apps/web/src/routes/a/+page.server.js').name, 'page.server');
  assert.equal(svelteKitFile('src/routes/api/x/server.ts'), null);
  assert.equal(svelteKitFile('src/lib/+server.ts'), null);
  assert.equal(svelteKitFile('src/routes/api/x/+server.svelte'), null);
  assert.deepEqual(routesOf('src/lib/api/server.ts', 'export const GET = () => new Response("x")'), []);
});

test('+server.ts: each exported method is an endpoint, in every way of exporting it', () => {
  assert.deepEqual(routesOf('src/routes/api/a/+server.ts', [
    `export const GET: RequestHandler = async () => json([]);`,
    `export async function POST({ request }) { return json(await request.json()); }`,
    `const remove = () => new Response(null, { status: 204 });`,
    `export { remove as DELETE };`,
    `export const prerender = false;`,
    `export const _helper = () => 1;`,
  ].join('\n')), ['GET /api/a', 'POST /api/a', 'DELETE /api/a']);
  assert.deepEqual(routesOf('src/routes/api/b/+server.js', `export function fallback() { return new Response('x'); }`), ['ANY /api/b']);
  assert.deepEqual(routesOf('src/routes/api/c/+server.ts', `// export const GET = () => 1\nexport const get = () => 1;`), []);
});

test('+page.server.ts: load is a GET, form actions one POST that lists them; +layout.server.ts load is a GET', () => {
  const page = extract([
    `export const load = async () => ({});`,
    `export const actions = {`,
    `  default: async ({ request }) => ({}),`,
    `  rename: async (e) => { const x = { nested: 1 }; return x; },`,
    `  async archive() {},`,
    `};`,
  ].join('\n'), 'typescript', 'src/routes/(app)/projects/+page.server.ts').routes;
  assert.deepEqual(page.map((r) => `${r.method} ${r.path}`), ['GET /projects', 'POST /projects']);
  assert.deepEqual(page[1].actions, ['default', 'rename', 'archive']);
  assert.equal(page[0].kind, 'load');
  assert.equal(page[1].kind, 'actions');
  assert.deepEqual(routesOf('src/routes/admin/+layout.server.ts', `export const load = () => ({});\nexport const actions = {};`), ['GET /admin']);
  assert.deepEqual(routesOf('src/routes/x/+page.server.ts', `export const prerender = true;`), []);
});

test('the fixture app\'s endpoints, with optional and rest segments, groups left out, and a prerendered feed', () => {
  assert.deepEqual(routeKeys(graph), [
    'DELETE /api/projects/[id]', 'GET /', 'GET /admin/export', 'GET /api/feed', 'GET /api/feed/[format]', 'GET /api/files/[...path]',
    'GET /api/posts', 'GET /api/projects/[id]', 'GET /dashboard', 'GET /sitemap.xml', 'PATCH /api/projects/[id]',
    'POST /api/posts', 'POST /api/webhooks/billing', 'POST /api/webhooks/legacy', 'POST /dashboard',
  ].sort());
  const sitemap = scan.routes.find((r) => r.path === '/sitemap.xml');
  assert.equal(sitemap.prerender, true);
});

test('$lib, the config\'s alias (with and without a star), $app/* and ./$types all resolve; nothing is left unresolved', () => {
  const edge = (from, to) => scan.edges.some((e) => e.from === from && e.to === to);
  assert.ok(edge('src/routes/+page.svelte', 'src/components/Card.svelte'), '$components/Card.svelte');
  assert.ok(edge('src/components/Card.svelte', 'src/lib/components/Button.svelte'), '$lib/components/Button.svelte');
  assert.ok(edge('src/routes/api/webhooks/billing/+server.ts', 'src/lib/server/webhooks.ts'), '$shared/webhooks');
  assert.ok(edge('src/routes/api/posts/+server.ts', 'src/lib/server/posts.ts'), '$lib/server/posts');
  assert.ok(edge('src/hooks.server.ts', 'src/lib/server/auth.ts'), '$lib/server/auth');
  assert.ok(scan.externals.some((e) => e.id === 'npm:@sveltejs/kit'), '$app/* and $env/* are the SvelteKit package');
  assert.ok(!scan.externals.some((e) => /^npm:\$/.test(e.id)));
  const summary = run('scan.mjs', root);
  assert.match(summary, /IMPORT EDGES .* 0 unresolved/);
});

test('the same names left alone outside a SvelteKit project', () => {
  const plain = makeProject({
    'package.json': JSON.stringify({ name: 'plain' }),
    'src/a.ts': `import { x } from '$lib/x';\nimport t from './$types';\nexport const a = x;`,
    'src/lib/x.ts': `export const x = 1;`,
  });
  try {
    run('scan.mjs', plain);
    const s = readJson(path.join(plain, 'floorplan', '.cache', 'scan.json'));
    assert.equal(s.edges.length, 0);
  } finally { cleanup(plain); }
});

test('Screens: each page is a screen, groups are not in its address, layouts wrap it', () => {
  const urls = graph.screens.map((s) => s.url).sort();
  assert.deepEqual(urls, ['/', '/blog/:slug', '/dashboard', '/docs/*', '/pricing']);
  const dash = graph.screens.find((s) => s.url === '/dashboard');
  const ids = dash.behind.map((b) => b.id);
  assert.ok(ids.includes('f:src/routes/(app)/+layout.svelte'), 'its own group layout');
  assert.ok(ids.includes('f:src/routes/+layout.svelte'), 'the root layout around that');
  assert.ok(ids.includes('f:src/lib/components/Button.svelte'), 'what the root layout uses');
  assert.ok(dash.behind.some((b) => b.kind === 'request' && /Save dashboard form|Load dashboard page/.test(graph.routes[+b.id.slice(2)]?.name || '')), 'its own load and form action');
  const home = graph.screens.find((s) => s.url === '/');
  assert.ok(home.behind.some((b) => b.id === 'f:src/routes/api/posts/+server.ts'), 'the endpoint its fetch reaches');
});

test('requests: fetch in a .svelte file (a method on the next lines too), a page to its own load and actions, a form\'s own action', () => {
  const http = scan.http.map((h) => `${h.from} -> ${h.method} ${h.path}`);
  assert.ok(http.includes('src/routes/+page.svelte -> GET /api/posts'));
  assert.ok(http.includes('src/routes/(app)/dashboard/+page.svelte -> DELETE /api/projects/[id]'));
  assert.ok(http.includes('src/routes/(app)/dashboard/+page.svelte -> GET /dashboard'), 'its load');
  assert.ok(http.includes('src/routes/(app)/dashboard/+page.svelte -> POST /dashboard'), 'its form action');
  assert.ok(http.includes('src/routes/+layout.svelte -> GET /'), 'the layout\'s load');
  assert.ok(!http.some((h) => h.startsWith('src/routes/(marketing)/pricing')), 'a page with no server file asks for nothing');
});

test('a <form method="post" action="/path"> is a request to that path; ?/name and no action are the page\'s own', () => {
  const calls = (src) => extract(src, 'svelte', 'src/routes/x/+page.svelte').calls.map((c) => `${c.method} ${c.path}`);
  assert.deepEqual(calls(`<form method="POST" action="/api/subscribe"><button/></form>`), ['POST /api/subscribe']);
  assert.deepEqual(calls(`<form method="post" action="?/save"></form><form method="post"></form>`), []);
  assert.deepEqual(calls(`<form action="/search"></form>`), []);
  assert.deepEqual(calls(`<form method="post" action="//evil.example/x"></form>`), []);
});

test('Health: who may call each endpoint, by what the handler and its helpers do', () => {
  const open = openEndpoints(graph);
  // no check anywhere: a PATCH that only reads locals.session for a log line, a DELETE, an unsigned webhook, a file read
  assert.deepEqual(open, ['DELETE /api/projects/[id]', 'GET /api/files/[...path]', 'PATCH /api/projects/[id]', 'POST /api/webhooks/legacy']);
});

test('Health: a locals.session check that turns callers away, a requireUser() helper, a form action\'s own check and a signature helper in another file all count', () => {
  const open = new Set(openEndpoints(graph));
  assert.ok(!open.has('GET /api/projects/[id]'), 'if (!locals.session) error(401)');
  assert.ok(!open.has('POST /api/posts'), 'requireUser(event), defined in $lib/server/auth');
  assert.ok(!open.has('GET /dashboard'), 'load calls requireUser');
  assert.ok(!open.has('POST /dashboard'), 'a form action checking locals.session');
  assert.ok(!open.has('POST /api/webhooks/billing'), 'verifyBillingSignature, a helper in another file reached through the $shared alias');
  assert.ok(!open.has('GET /api/posts'), 'a cacheable answer is public on purpose');
  assert.ok(!open.has('GET /sitemap.xml'), 'a prerendered file');
});

test('Health: hooks.server.ts that turns callers away from /admin covers /admin and nothing else, and is named', () => {
  const open = new Set(openEndpoints(graph));
  assert.ok(!open.has('GET /admin/export'));
  const wide = graph.health.issues.flatMap((i) => i.items);
  assert.ok(wide.every((id) => !id.startsWith('r:') || graph.routes[+id.slice(2)].p !== '/admin/export'));
  const note = JSON.stringify(graph.health);
  assert.match(note, /hooks\.server\.ts/);
});

test('Health: the issue is named for the route\'s folder, not "+server"', () => {
  const titles = graph.health.issues.filter((i) => i.kind === 'unprotected-endpoint').map((i) => i.title);
  assert.ok(titles.some((t) => /api\/projects\/\[id\]/.test(t)), titles.join('\n'));
  assert.ok(titles.every((t) => !/\+server/.test(t)), titles.join('\n'));
});

test('Cloudflare bindings an app reads from platform.env are outside services; one it never reads is left out', () => {
  const cf = scan.externals.filter((e) => e.eco === 'cloudflare').map((e) => e.name).sort();
  assert.deepEqual(cf, ['D1.DB', 'R2.FILES']);
  assert.ok(!scan.externals.some((e) => /CACHE|NEVER_READ|WEBHOOK_SECRET/.test(e.id)));
  const linked = graph.links.filter((l) => l.b === 'n:cloudflare').map((l) => l.a).sort();
  assert.ok(linked.includes('src/lib/server/posts.ts'.replace(/^/, 'f:')) || linked.some((a) => a.startsWith('f:src/routes/api/posts')));
  assert.ok(linked.includes('f:src/routes/api/files/[...path]/+server.ts'));
});

test('bindings come from wrangler.toml too, and from app.d.ts when no config is committed', () => {
  const proj = makeProject({
    'package.json': JSON.stringify({ devDependencies: { '@sveltejs/kit': '^2.0.0' } }),
    'wrangler.toml': ['name = "x"', '', '[[kv_namespaces]]', 'binding = "SESSIONS"', 'id = "abc"', '', '[[queues.producers]]', 'binding = "JOBS"', 'queue = "jobs"', '', '[ai]', 'binding = "AI"'].join('\n'),
    'src/app.d.ts': `declare global { namespace App { interface Platform { env: { UPLOADS: R2Bucket; SESSIONS: KVNamespace } } } }\nexport {};`,
    'src/routes/api/a/+server.ts': `export const GET = async ({ platform }) => new Response(await platform.env.SESSIONS.get('k'));`,
    'src/routes/api/b/+server.ts': `export const POST = async ({ platform: { env } }) => { await env.JOBS.send({}); await env['UPLOADS'].put('k', 'v'); return new Response(null); };`,
    'src/routes/api/c/+server.ts': `export const POST = async ({ platform }) => { const { AI } = platform.env; return new Response(await AI.run('m', {})); };`,
  });
  try {
    run('scan.mjs', proj);
    const s = readJson(path.join(proj, 'floorplan', '.cache', 'scan.json'));
    assert.deepEqual(s.externals.filter((e) => e.eco === 'cloudflare').map((e) => e.name).sort(), ['AI.AI', 'KV.SESSIONS', 'Queue.JOBS', 'R2.UPLOADS']);
  } finally { cleanup(proj); }
});

/** Maps a small SvelteKit project and returns what Health says is open to anyone. */
function health(files) {
  const proj = makeProject({ 'package.json': JSON.stringify({ devDependencies: { '@sveltejs/kit': '^2.0.0' } }), ...files }, {
    arch: { project: { name: 'x', summary: 'x' }, nodes: [{ id: 'app', label: 'App', kind: 'service', summary: 'x', paths: ['src/**'] }] },
  });
  try {
    run('scan.mjs', proj);
    run('build.mjs', proj, '--no-claude-md');
    const g = readGraph(proj);
    return { open: openEndpoints(g), graph: g };
  } finally { cleanup(proj); }
}

test('hooks.server.ts: a handle that only fills event.locals protects nothing; one that turns callers away protects every endpoint', () => {
  const api = { 'src/routes/api/x/+server.ts': `export const POST = async ({ request }) => { await save(await request.json()); return new Response('ok'); };\nasync function save(b) {}` };
  const fills = health({ ...api, 'src/hooks.server.ts': `export const handle = async ({ event, resolve }) => { event.locals.session = await lookup(event); return resolve(event); };` });
  assert.deepEqual(fills.open, ['POST /api/x']);
  const turnsAway = health({ ...api, 'src/hooks.server.ts': `import { error } from '@sveltejs/kit';\nexport const handle = async ({ event, resolve }) => { event.locals.session = await lookup(event); if (!event.locals.session) error(401, 'no'); return resolve(event); };` });
  assert.deepEqual(turnsAway.open, []);
  const bearer = health({ ...api, 'src/hooks.server.ts': `export const handle = async ({ event, resolve }) => { const h = event.request.headers.get('authorization'); if (!h) return new Response('no', { status: 401 }); return resolve(event); };` });
  assert.deepEqual(bearer.open, []);
});

test('hooks.server.ts: a check on some paths covers those paths; one whose paths can\'t be read covers none; a redirect to a sign-in page counts', () => {
  const api = {
    'src/routes/api/x/+server.ts': `export const POST = async ({ request }) => { await save(await request.json()); return new Response('ok'); };\nasync function save(b) {}`,
    'src/routes/admin/y/+server.ts': `export const POST = async ({ request }) => { await save(await request.json()); return new Response('ok'); };\nasync function save(b) {}`,
  };
  const some = health({ ...api, 'src/hooks.server.ts': `import { redirect } from '@sveltejs/kit';\nexport const handle = async ({ event, resolve }) => { if (event.url.pathname.startsWith('/admin') && !event.locals.user) redirect(303, '/login'); return resolve(event); };` });
  assert.deepEqual(some.open, ['POST /api/x']);
  const unreadable = health({ ...api, 'src/hooks.server.ts': `import { redirect } from '@sveltejs/kit';\nexport const handle = async ({ event, resolve }) => { if (needsLogin(event.url.pathname) && !event.locals.user) redirect(303, '/login'); return resolve(event); };` });
  assert.deepEqual(unreadable.open.sort(), ['POST /admin/y', 'POST /api/x']);
});

test('handlers: look-alikes that are not a check stay open', () => {
  const r = health({
    // reads the session without turning anyone away; names that only sound like checks; a comment; a response helper
    'src/routes/api/a/+server.ts': `export const POST = async ({ locals, request }) => { const who = locals.user?.name ?? 'guest'; await save(who, await request.json()); return new Response('ok'); };\nasync function save(a, b) {}`,
    'src/routes/api/b/+server.ts': `// requireUser(event) is called by the layout\nexport const POST = async ({ request }) => { await checkoutCart(await request.json()); return new Response('ok'); };\nasync function checkoutCart(b) {}`,
    'src/routes/api/c/+server.ts': `import { respond } from '$lib/respond';\nexport const DELETE = async ({ params }) => { await remove(params.id); return respond(401 === 1 ? 'x' : 'y'); };\nasync function remove(id) {}`,
    'src/lib/respond.ts': `export const respond = (s: string) => new Response(s);`,
  });
  assert.deepEqual(r.open.sort(), ['DELETE /api/c', 'POST /api/a', 'POST /api/b']);
});

test('handlers: a check inside a helper in the same file or one file away counts, two files away too; a helper that only builds a response does not', () => {
  const r = health({
    'src/routes/api/a/+server.ts': `import { event as ev } from '$lib/x';\nconst guard = (e) => { if (!e.locals.session) throw new Response('no', { status: 401 }); };\nexport const POST = async (e) => { guard(e); return new Response('ok'); };`,
    'src/routes/api/b/+server.ts': `import { gate } from '$lib/gate';\nexport const POST = async (e) => { gate(e); return new Response('ok'); };`,
    'src/lib/gate.ts': `import { requireMember } from './member';\nexport const gate = (e) => { requireMember(e); };`,
    'src/lib/member.ts': `export function requireMember(e) { const s = e.locals.session; if (!s) throw new Response('no', { status: 403 }); return s; }`,
    'src/routes/api/c/+server.ts': `import { done } from '$lib/done';\nexport const POST = async () => done();`,
    'src/lib/done.ts': `export const done = () => new Response('ok', { status: 200 });`,
  });
  assert.deepEqual(r.open, ['POST /api/c']);
});

test('webhooks: a signature checked by a custom verify helper (here or in another file) is not an unsigned webhook; a webhook with none is', () => {
  const r = health({
    'src/routes/api/hooks/signed/+server.ts': `import { verifyProviderSignature } from '$lib/sig';\nexport const POST = async ({ request }) => { const body = await request.text(); if (!(await verifyProviderSignature(body, request.headers.get('x-sig')))) return new Response('bad', { status: 400 }); await handle(body); return new Response('ok'); };\nasync function handle(b) {}`,
    'src/routes/api/hooks/delegated/+server.ts': `import { handleEvent } from '$lib/events';\nexport const POST = async ({ request }) => handleEvent(await request.text(), request.headers);`,
    'src/lib/events.ts': `export async function handleEvent(raw: string, headers: Headers) { const mac = await hmac(raw); if (mac !== headers.get('x-signature')) return new Response('no', { status: 400 }); return new Response('ok'); }\nasync function hmac(s: string) { return s; }`,
    'src/routes/api/hooks/unsigned/+server.ts': `export const POST = async ({ request }) => { await handle(await request.json()); return new Response('ok'); };\nasync function handle(b) {}`,
    'src/lib/sig.ts': `export async function verifyProviderSignature(body: string, sig: string | null) { return !!sig && sig.length > body.length; }`,
  });
  assert.deepEqual(r.open, ['POST /api/hooks/unsigned']);
});

test('a Stripe webhook that verifies through a project helper named verify…Signature is a signed one', () => {
  const r = health({
    'src/routes/api/stripe/webhook/+server.ts': `import { verifyStripeSignature } from '$lib/stripe';\nexport const POST = async ({ request }) => { const raw = await request.text(); await verifyStripeSignature(raw, request.headers.get('stripe-signature')); const event = JSON.parse(raw); if (event.type === 'checkout.session.completed') await fulfil(event); return new Response('ok'); };\nasync function fulfil(e) {}`,
    'src/lib/stripe.ts': `export async function verifyStripeSignature(raw: string, header: string | null) { if (!header) throw new Error('no signature'); }`,
  });
  assert.deepEqual(r.graph.health.issues.filter((i) => i.kind === 'stripe-webhook'), []);
  assert.deepEqual(r.open, []);
});

test('reading endpoints that hold nothing private are public on purpose; ones that read the session or the database are not', () => {
  const r = health({
    'src/routes/api/version/+server.ts': `export const GET = () => new Response(JSON.stringify({ v: 1 }));`,
    'src/routes/api/me/+server.ts': `export const GET = ({ locals }) => new Response(JSON.stringify(locals.session));`,
    'src/routes/api/rows/+server.ts': `export const GET = async ({ platform }) => new Response(JSON.stringify((await platform.env.DB.prepare('select 1').all()).results));`,
  });
  assert.deepEqual(r.open.sort(), ['GET /api/me', 'GET /api/rows']);
});

// ---------- review findings: what a hooks check covers, and where a handler ends ----------
const healthOf = (files) => {
  const r = makeProject({ 'package.json': '{"name":"a","devDependencies":{"@sveltejs/kit":"2"}}', 'svelte.config.js': 'export default {};', ...files }, { arch: { project: { name: 'a', summary: 'x' }, nodes: [{ id: 'app', label: 'App', kind: 'service', summary: 'x', paths: ['**'] }] } });
  try { run('scan.mjs', r); run('build.mjs', r, '--no-claude-md'); return openEndpoints(readGraph(r)); } finally { cleanup(r); }
};
const POST_SAVE = 'import { json } from "@sveltejs/kit";\nexport const POST = async ({ request }) => json(await request.json());\n';

test('a hooks check that skips some paths covers the others only, never the skipped ones', () => {
  const hooks = `import { redirect } from '@sveltejs/kit';\nexport const handle = async ({ event, resolve }) => {\n  if (event.url.pathname.startsWith('/api/webhooks')) return resolve(event);\n  if (!event.locals.user) throw redirect(303, '/login');\n  return resolve(event);\n};\n`;
  const open = healthOf({ 'src/hooks.server.ts': hooks, 'src/routes/api/webhooks/in/+server.ts': POST_SAVE, 'src/routes/api/notes/+server.ts': POST_SAVE });
  assert.ok(open.includes('POST /api/webhooks/in'));
});

test('a login check written below a handler is not that handler\'s check', () => {
  const file = `import { json } from '@sveltejs/kit';\nexport const POST = async ({ request }) => json(await request.json());\n\nfunction requireUser(event) {\n  if (!event.locals.user) throw new Error('no');\n}\n`;
  assert.deepEqual(healthOf({ 'src/routes/api/notes/+server.ts': file }), ['POST /api/notes']);
});
