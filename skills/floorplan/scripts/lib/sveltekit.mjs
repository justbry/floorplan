// SvelteKit. An app's routes are files: src/routes/**/+server.ts answers requests (one exported function per
// method), +page.server.ts and +layout.server.ts hold `load` (a GET for the page's data) and `actions` (the
// POSTs of its <form>s), +page.svelte is a screen and +layout.svelte wraps the screens under it. Folders become
// the address: [id] is a parameter, [[id]] an optional one, [...rest] the rest of the address, (group) folders
// are left out of it, and a matcher ([id=integer]) is only a check on the parameter.
//
// This file reads that structure and the things around it that have no import line:
//   - the endpoints a route file defines (extract.mjs calls svelteKitRoutes for each file)
//   - $lib, $app/*, $env/* and the `alias` setting of svelte.config.js (resolve.mjs calls svelteKitResolver)
//   - the layouts around each screen, and the requests a screen makes to its own load and form actions
//   - Cloudflare bindings (KV, D1, R2…) read from platform.env, as outside services and data stores
import fs from 'node:fs';
import path from 'node:path';


const posix = path.posix;

/** Source without its comments (line and block), keeping strings of any quote style as they are and the text's length. */
function stripComments(src) {
  let out = '', i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c && !(c !== '`' && src[j] === '\n')) j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1); i = j + 1;
    } else if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') { out += ' '; i++; }
    } else if (c === '/' && n === '*') {
      const e = src.indexOf('*/', i + 2);
      const stop = e < 0 ? src.length : e + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' '); i = stop;
    } else { out += c; i++; }
  }
  return out;
}
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const SCRIPT_EXT = /^(?:ts|js|mts|mjs)$/;
const MAX_CONFIG = 512 * 1024;

// src/routes/<folders>/+name[@reset].ext  (a routes folder named `routes` further down belongs to the address)
const ROUTE_FILE = /^((?:.*?\/)?(?:src\/)?routes)\/((?:[^/]+\/)*)\+(server|page\.server|layout\.server|page|layout|error)(@[^./]*)?\.(\w+)$/;

/** What a file under a SvelteKit routes folder is: { dir, segs, name, reset, ext }, or null for any other file. */
export function svelteKitFile(p) {
  const m = ROUTE_FILE.exec(p);
  if (!m) return null;
  const name = m[3], ext = m[5];
  const script = SCRIPT_EXT.test(ext);
  if ((name === 'server' || name.endsWith('.server')) ? !script : (ext !== 'svelte' && !script)) return null;
  if (name === 'error' && ext !== 'svelte') return null;
  return { root: m[1], segs: m[2].split('/').filter(Boolean), name, reset: m[4] ? m[4].slice(1) : null, ext };
}

/**
 * The addresses of a route folder. Groups are left out, a matcher is dropped, and an optional parameter gives
 * both addresses ('/blog/[[page]]' answers /blog and /blog/[page]). Parameters keep their brackets, as Next.js
 * routes do, so the request matcher reads them as parameters.
 */
export function svelteKitPaths(segs) {
  let variants = [[]];
  for (const s of segs) {
    if (/^\(.*\)$/.test(s)) continue; // a group
    const m = /^\[(\[)?(\.\.\.)?([^\]=[]+)(?:=[^\]]*)?\]\]?$/.exec(s);
    if (!m) { variants = variants.map((v) => [...v, s]); continue; }
    const seg = `[${m[2] ? '...' : ''}${m[3]}]`;
    if (m[1]) variants = [...variants.map((v) => [...v, seg]), ...variants].slice(0, 8); // optional
    else variants = variants.map((v) => [...v, seg]);
  }
  return [...new Set(variants.map((v) => '/' + v.join('/')))];
}

/** Top-level keys of the object literal whose `{` is at `open`: the names of the form actions in `actions = { … }`. */
function objectKeys(code, open) {
  const keys = [];
  let depth = 0, last = '';
  const stop = Math.min(code.length, open + 20000);
  for (let i = open; i < stop; i++) {
    const c = code[i];
    if (c === '"' || c === "'" || c === '`') {
      let e = i + 1;
      while (e < stop && code[e] !== c) e += code[e] === '\\' ? 2 : 1;
      const name = code.slice(i + 1, e);
      if (depth === 1 && (last === '{' || last === ',') && /^[\w$-]+$/.test(name) && /^\s*[:(]/.test(code.slice(e + 1, e + 8))) keys.push(name);
      i = e; last = c; continue;
    }
    if (c === '{' || c === '(' || c === '[') { depth++; last = c; continue; }
    if (c === '}' || c === ')' || c === ']') { depth--; if (depth <= 0) break; last = c; continue; }
    if (/\s/.test(c)) continue;
    if (depth === 1 && (last === '{' || last === ',') && /[A-Za-z_$]/.test(c)) {
      const m = /^(?:async\s+)?([A-Za-z_$][\w$]*)\s*[:(]/.exec(code.slice(i, i + 100));
      if (m) keys.push(m[1]);
    }
    last = c;
  }
  return keys;
}

/** The names a file exports, with where each is written: `export const GET`, `export async function POST`, `export { x as GET }`. */
function exportedNames(code) {
  const out = new Map();
  for (const m of code.matchAll(/(?:^|[;\n}])[ \t]*export\s+(?:async\s+)?(?:function\*?|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) if (!out.has(m[1])) out.set(m[1], m.index + m[0].length - m[1].length);
  for (const m of code.matchAll(/(?:^|[;\n}])[ \t]*export\s*(?:type\s*)?\{([^}]{0,4000})\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name && /^[A-Za-z_$][\w$]*$/.test(name) && !out.has(name)) out.set(name, m.index);
    }
  }
  return out;
}

/**
 * The endpoints a SvelteKit route file defines, as extract.mjs route records:
 *   +server.ts          one per exported GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS (`fallback` answers any other method)
 *   +page.server.ts     `load` is a GET for the page's data, `actions` one POST for its form actions
 *   +layout.server.ts   `load` is a GET for the data every page under the layout shares
 * `at` turns an offset in `code` into a line number.
 */
export function svelteKitRoutes(filePath, code, at) {
  const f = svelteKitFile(filePath);
  if (!f || !SCRIPT_EXT.test(f.ext) || !['server', 'page.server', 'layout.server'].includes(f.name)) return [];
  const names = exportedNames(code);
  const paths = svelteKitPaths(f.segs);
  const out = [];
  const add = (method, line, extra) => { for (const p of paths) out.push({ method, path: p, var: null, line, framework: 'sveltekit', ...extra }); };
  if (f.name === 'server') {
    const prerender = /(?:^|[;\n}])[ \t]*export\s+const\s+prerender\s*(?::[^=\n]{1,40})?=\s*true\b/.test(code);
    for (const m of METHODS) if (names.has(m)) add(m, at(names.get(m)), { kind: 'server', ...(prerender && m === 'GET' ? { prerender: true } : {}) });
    if (names.has('fallback')) add('ANY', at(names.get('fallback')), { kind: 'server' });
    return out;
  }
  if (names.has('load')) {
    const prerender = /(?:^|[;\n}])[ \t]*export\s+const\s+prerender\s*(?::[^=\n]{1,40})?=\s*true\b/.test(code);
    add('GET', at(names.get('load')), { kind: 'load', handler: 'load', ...(prerender ? { prerender: true } : {}) });
  }
  if (f.name === 'page.server' && names.has('actions')) {
    const i = names.get('actions');
    const open = code.indexOf('{', code.indexOf('=', i) + 1);
    const eq = code.indexOf('=', i);
    const keys = eq > 0 && open > 0 && open - eq < 60 ? [...new Set(objectKeys(code, open))] : [];
    add('POST', at(i), { kind: 'actions', handler: 'actions', ...(keys.length ? { actions: keys } : {}) });
  }
  return out;
}

/** `<form method="post" action="/api/x">` in a Svelte file: a request to /api/x (an action starting `?/` or none is the page's own). */
export function svelteFormCalls(code, at) {
  const out = [];
  for (const m of code.matchAll(/<form\b([^>]{0,600})>/gi)) {
    const attrs = m[1];
    const method = /\bmethod\s*=\s*["']?(post|put|patch|delete)\b/i.exec(attrs)?.[1];
    if (!method) continue;
    const action = /\baction\s*=\s*["']([^"'{}$\s]+)["']/.exec(attrs)?.[1];
    if (!action || !/^\/[^/]/.test(action)) continue;
    out.push({ path: action.split('?')[0], method: method.toUpperCase(), line: at(m.index) });
  }
  return out;
}

// ---------- apps: where each SvelteKit project is, and what its configuration says ----------

const CONFIG_FILE = /(?:^|\/)(?:svelte\.config\.(?:js|mjs|cjs|ts)|vite\.config\.(?:js|mjs|cjs|ts|mts))$/;

function readText(root, p) {
  try {
    const abs = path.join(root, p);
    if (fs.statSync(abs).size > MAX_CONFIG) return '';
    return fs.readFileSync(abs, 'utf8');
  } catch { return ''; }
}

/** The `alias: { $x: 'src/x' }` entries and `files: { lib, routes }` settings of a SvelteKit config's text. */
function configSettings(text) {
  const code = stripComments(text);
  const alias = [];
  const block = /\balias\s*:\s*\{([^{}]{0,4000})\}/.exec(code)?.[1];
  if (block) for (const m of block.matchAll(/(?:(["'])([^"'\n]+)\1|([A-Za-z_$][\w$]*))\s*:\s*(?:[A-Za-z_$][\w$.]*\(\s*)?(["'])([^"'\n]+)\4/g)) alias.push([m[2] ?? m[3], m[5]]);
  const files = /\bfiles\s*:\s*\{([^{}]{0,1000})\}/.exec(code)?.[1] || '';
  const lib = /\blib\s*:\s*(["'])([^"'\n]+)\1/.exec(files)?.[2];
  return { alias, lib };
}

/**
 * The SvelteKit projects among the scanned files: { dir, lib, alias } for each folder that has a svelte.config,
 * a vite.config calling sveltekit(), or a package.json naming @sveltejs/kit. Innermost first.
 */
export function svelteKitApps(root, files) {
  const dirs = new Map(); // dir -> { dir, configs: [path] }
  const note = (dir, config) => { const a = dirs.get(dir) || { dir, configs: [] }; if (config) a.configs.push(config); dirs.set(dir, a); };
  for (const f of files) {
    const base = posix.basename(f.path);
    const dir = posix.dirname(f.path) === '.' ? '' : posix.dirname(f.path);
    if (/^svelte\.config\./.test(base) && CONFIG_FILE.test(f.path)) note(dir, f.path);
    else if (CONFIG_FILE.test(f.path) && /\bsveltekit\s*\(/.test(readText(root, f.path))) note(dir, f.path);
    else if (base === 'package.json' && /["']@sveltejs\/kit["']/.test(readText(root, f.path))) note(dir, null);
  }
  const apps = [];
  for (const { dir, configs } of dirs.values()) {
    const alias = [];
    let lib = 'src/lib';
    for (const c of configs) {
      const s = configSettings(readText(root, c));
      alias.push(...s.alias);
      if (s.lib) lib = s.lib.replace(/^\.\//, '');
    }
    apps.push({ dir, lib, alias, configs });
  }
  return apps.sort((a, b) => b.dir.length - a.dir.length);
}

/** The app a file belongs to: the innermost one whose folder holds it. */
export const appOf = (apps, p) => apps.find((a) => !a.dir || p.startsWith(a.dir + '/')) || null;

/**
 * resolve.mjs's hook for SvelteKit's own import names, or a function answering null for everything else:
 *   $lib/…, and `alias` entries of the config    → the file (tryFile finds the extension)
 *   $app/…, $env/…, $service-worker              → the @sveltejs/kit package
 *   ./$types                                     → generated by SvelteKit, not a file in the project
 */
export function svelteKitResolver(root, files, tryFile) {
  const apps = svelteKitApps(root, files);
  if (!apps.length) return () => null;
  return (from, spec) => {
    const app = appOf(apps, from);
    if (!app) return null;
    if (/(?:^|\/)\$types(?:\.js)?$/.test(spec)) return { builtin: true };
    if (!spec.startsWith('$')) return null;
    if (/^\$(?:app|env)(?:\/|$)|^\$service-worker$/.test(spec)) return { external: '@sveltejs/kit', eco: 'npm' };
    const under = (target, rest) => tryFile(posix.join(app.dir, target.replace(/^\.\//, ''), rest));
    for (const [key, target] of [...app.alias].sort((a, b) => b[0].length - a[0].length)) {
      const k = key.replace(/\/\*$/, '');
      if (spec === k) { const hit = under(target.replace(/\/\*$/, ''), ''); if (hit) return { file: hit }; }
      else if (spec.startsWith(k + '/')) { const hit = under(target.replace(/\/\*$/, ''), spec.slice(k.length + 1)); if (hit) return { file: hit }; }
    }
    if (spec === '$lib' || spec.startsWith('$lib/')) {
      const hit = under(app.lib, spec.slice(5));
      return hit ? { file: hit } : { unresolved: true };
    }
    return null;
  };
}

// ---------- layouts and the requests a screen makes to its own server code ----------

/**
 * Links between a SvelteKit app's route files that have no import line:
 *  - a screen (+page.svelte) to the layout around it, and each layout to the one around it, following `@` resets
 *  - a screen or layout to its universal load (+page.ts, +layout.ts), which runs with it
 *  - requests from a screen to the endpoints of its own +page.server.ts (its load, and its form actions when it
 *    has a POST form), and from a layout to its +layout.server.ts load
 * `routes` are the resolved endpoints (file, method, path, line); `read` gives a file's text.
 * @returns { edges: [{ from, to, names }], http: [{ from, to, method, path, call, line, routeLine }], layouts: n }
 */
export function svelteKitLinks(files, routes, read) {
  const byPath = new Map();
  const edges = [], http = [];
  let layouts = 0;
  for (const f of files) {
    const k = f.category === 'code' ? svelteKitFile(f.path) : null;
    if (k) byPath.set(f.path, { f, k });
  }
  if (!byPath.size) return { edges, http, layouts };
  const has = (p) => byPath.has(p);
  const dirOf = (k) => k.root + (k.segs.length ? '/' + k.segs.join('/') : '');
  /** The layout file in a folder (a `+layout@.svelte` reset one counts too), or null. */
  const layoutIn = (dir) => {
    for (const { f, k } of byPath.values()) if (k.name === 'layout' && k.ext === 'svelte' && dirOf(k) === dir) return f.path;
    return null;
  };
  const layoutDirs = new Map(); // dir -> layout path, built once
  for (const { f, k } of byPath.values()) if (k.name === 'layout' && k.ext === 'svelte') layoutDirs.set(dirOf(k), f.path);
  const nearestLayout = (k, above) => {
    // the folders from the file's own (or its parent's, for a layout) up to the routes folder
    const chain = [];
    const segs = above ? k.segs.slice(0, -1) : k.segs;
    if (above && !k.segs.length) return null;
    for (let i = segs.length; i >= 0; i--) chain.push(k.root + (i ? '/' + segs.slice(0, i).join('/') : ''));
    let start = 0;
    if (k.reset != null) {
      // +page@.svelte: the root layout; +page@(group).svelte, +page@[id].svelte: the layout in that folder
      const target = k.reset;
      const at = target === '' ? chain.length - 1 : chain.findIndex((d) => posix.basename(d) === target);
      if (at >= 0) start = at;
    }
    for (let i = start; i < chain.length; i++) if (layoutDirs.has(chain[i])) return layoutDirs.get(chain[i]);
    return null;
  };
  const routeOf = (file, method) => routes.find((r) => r.file === file && r.method === method && r.framework === 'sveltekit');
  for (const { f, k } of byPath.values()) {
    if (k.ext !== 'svelte' || (k.name !== 'page' && k.name !== 'layout')) continue;
    const layout = nearestLayout(k, k.name === 'layout');
    if (layout && layout !== f.path) { edges.push({ from: f.path, to: layout, names: ['default'] }); layouts++; }
    const dir = dirOf(k);
    const sib = (n) => ['ts', 'js', 'mts', 'mjs'].map((e) => `${dir}/+${n}.${e}`).find(has) || null;
    const universal = sib(k.name);
    if (universal) edges.push({ from: f.path, to: universal, names: ['default'] });
    const server = sib(k.name + '.server');
    if (!server) continue;
    const load = routeOf(server, 'GET');
    if (load) http.push({ from: f.path, to: server, method: 'GET', path: load.path, call: load.path, line: 1, routeLine: load.line });
    const post = k.name === 'page' && routeOf(server, 'POST');
    if (post && /<form\b[^>]*\bmethod\s*=\s*["']?post\b|\buse:enhance\b|\bsuperForm\s*\(/i.test(read(f.path))) {
      http.push({ from: f.path, to: server, method: 'POST', path: post.path, call: post.path, line: 1, routeLine: post.line });
    }
  }
  return { edges, http, layouts };
}

// ---------- Cloudflare bindings ----------

const WRANGLER = /(?:^|\/)wrangler\.(?:jsonc?|toml)$/;
const BINDING_KINDS = [
  ['kv_namespaces', 'KV', 'a key-value store'], ['d1_databases', 'D1', 'a database'], ['r2_buckets', 'R2', 'a file bucket'],
  ['queues.producers', 'Queue', 'a message queue'], ['durable_objects.bindings', 'DO', 'a Durable Object'], ['vectorize', 'Vectorize', 'a vector index'],
  ['services', 'Service', 'another Worker'], ['analytics_engine_datasets', 'Analytics', 'an analytics dataset'], ['hyperdrive', 'Hyperdrive', 'a database connection'],
];
const TYPE_KIND = { D1Database: 'D1', KVNamespace: 'KV', R2Bucket: 'R2', DurableObjectNamespace: 'DO', Queue: 'Queue', VectorizeIndex: 'Vectorize', Fetcher: 'Service', Hyperdrive: 'Hyperdrive', AnalyticsEngineDataset: 'Analytics' };

/** Bindings declared in a wrangler config's text: [{ name, kind }]. */
function wranglerBindings(text, isToml) {
  const out = [];
  if (!isToml) {
    let json = null;
    try { json = JSON.parse(stripComments(text.replace(/^\uFEFF/, '')).replace(/,(\s*[}\]])/g, '$1')); } catch { return out; }
    const walk = (cfg) => {
      for (const [key, kind] of BINDING_KINDS) {
        let v = cfg;
        for (const part of key.split('.')) v = v?.[part];
        for (const b of Array.isArray(v) ? v : []) if (typeof b?.binding === 'string' || typeof b?.name === 'string') out.push({ name: b.binding || b.name, kind });
      }
      if (cfg?.ai?.binding) out.push({ name: cfg.ai.binding, kind: 'AI' });
      if (cfg?.browser?.binding) out.push({ name: cfg.browser.binding, kind: 'Browser' });
    };
    walk(json);
    return out;
  }
  const tables = { kv_namespaces: 'KV', d1_databases: 'D1', r2_buckets: 'R2', vectorize: 'Vectorize', services: 'Service', hyperdrive: 'Hyperdrive', analytics_engine_datasets: 'Analytics' };
  for (const m of text.matchAll(/^\s*\[\[\s*([\w.]+)\s*\]\]\s*\n((?:(?!\s*\[)[^\n]*\n?)*)/gm)) {
    const kind = tables[m[1]] || (m[1] === 'queues.producers' ? 'Queue' : m[1] === 'durable_objects.bindings' ? 'DO' : null);
    const name = /^\s*(?:binding|name)\s*=\s*["']([^"'\n]+)["']/m.exec(m[2])?.[1];
    if (kind && name) out.push({ name, kind });
  }
  const ai = /^\s*\[ai\]\s*\n(?:[^\n\[]*\n)*?\s*binding\s*=\s*["']([^"'\n]+)["']/m.exec(text)?.[1];
  if (ai) out.push({ name: ai, kind: 'AI' });
  return out;
}

const KIND_WORDS = Object.fromEntries([...BINDING_KINDS.map(([, k, w]) => [k, w]), ['AI', 'Workers AI'], ['Browser', 'a browser'], ['Email', 'outgoing email']]);

/**
 * The Cloudflare bindings a SvelteKit app (adapter-cloudflare) reads from `platform.env`, as outside services:
 * each binding declared in a wrangler config (or typed in app.d.ts) that code in the app uses is an external
 * `cloudflare:<Kind>.<NAME>`, linked from the files that use it, so a part of the map can claim `cloudflare:*`.
 * @returns { externals: [{ id, eco, name, imports, files }], extEdges: [{ from, pkg, count }], bindings: [{ name, kind, config, files }] }
 */
export function cloudflareBindings(root, files, apps, extra = []) {
  const out = { externals: [], extEdges: [], bindings: [] };
  if (!apps.length) return out;
  const configs = files.filter((f) => WRANGLER.test(f.path));
  for (const app of apps) {
    const under = (p) => !app.dir || p.startsWith(app.dir + '/');
    const known = new Map(); // NAME -> { kind, config }
    for (const c of configs) {
      // the config next to the app, or at the repo's root above it
      const cdir = posix.dirname(c.path) === '.' ? '' : posix.dirname(c.path);
      if (cdir !== app.dir && !(cdir === '' && app.dir)) continue;
      for (const b of wranglerBindings(readText(root, c.path), /\.toml$/.test(c.path))) if (!known.has(b.name)) known.set(b.name, { kind: b.kind, config: c.path });
    }
    // bindings an Alchemy stack (alchemy.run.ts) gives the Worker, for what no wrangler config lists
    for (const b of extra) {
      const cdir = posix.dirname(b.config) === '.' ? '' : posix.dirname(b.config);
      if ((cdir === app.dir || cdir === '' || app.dir.startsWith(cdir + '/')) && !known.has(b.name)) known.set(b.name, { kind: b.kind, config: b.config });
    }
    // app.d.ts: `interface Platform { env: { DB: D1Database; SITES: KVNamespace } }`
    const types = files.filter((f) => under(f.path) && /(?:^|\/)app\.d\.ts$/.test(f.path));
    for (const t of types) {
      for (const m of readText(root, t.path).matchAll(/\b([A-Z][A-Z0-9_]*)\??\s*:\s*(D1Database|KVNamespace|R2Bucket|DurableObjectNamespace|Queue|VectorizeIndex|Fetcher|Hyperdrive|AnalyticsEngineDataset)\b/g)) {
        if (!known.has(m[1])) known.set(m[1], { kind: TYPE_KIND[m[2]], config: t.path });
      }
    }
    if (!known.size) continue;
    const names = [...known.keys()];
    const used = new RegExp(`(?:\\benv|\\.env|\\bplatform)\\??\\.(${names.map((n) => n.replace(/[^\w]/g, '\\$&')).join('|')})\\b|(?:\\benv|\\.env)\\??\\[\\s*["'](${names.map((n) => n.replace(/[^\w]/g, '\\$&')).join('|')})["']\\s*\\]|\\{([^{}]{0,300})\\}\\s*=\\s*(?:[\\w$.?]*\\bplatform\\??\\.env|env)\\b`, 'g');
    const usage = new Map(); // NAME -> Map(file -> count)
    for (const f of files) {
      if (!under(f.path) || f.category !== 'code' || f.tooLarge || !['typescript', 'javascript', 'svelte'].includes(f.lang) || /\.d\.ts$/.test(f.path)) continue;
      if (/(^|\/)(tests?|__tests__|e2e|spec)\/|\.(test|spec)\.[a-z]+$/.test(f.path)) continue;
      const src = readText(root, f.path);
      if (!/\benv\b|platform/.test(src)) continue;
      for (const m of src.matchAll(used)) {
        const hits = m[1] || m[2] ? [m[1] || m[2]] : (m[3] || '').split(',').map((s) => s.trim().split(/\s*:\s*/)[0]).filter((n) => known.has(n));
        for (const n of hits) { if (!usage.has(n)) usage.set(n, new Map()); usage.get(n).set(f.path, (usage.get(n).get(f.path) || 0) + 1); }
      }
    }
    for (const [name, byFile] of usage) {
      const { kind, config } = known.get(name);
      const id = `cloudflare:${kind}.${name}`;
      if (out.externals.some((e) => e.id === id)) continue;
      out.externals.push({ id, eco: 'cloudflare', name: `${kind}.${name}`, imports: [...byFile.values()].reduce((a, b) => a + b, 0), files: byFile.size });
      for (const [from, count] of byFile) out.extEdges.push({ from, pkg: id, count });
      out.bindings.push({ name, kind, config, what: KIND_WORDS[kind] || kind, files: byFile.size });
    }
  }
  return out;
}
