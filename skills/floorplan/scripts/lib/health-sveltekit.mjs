// Health for SvelteKit: who may call each endpoint (sveltekit.mjs finds them; health.mjs asks per route).
//
// A SvelteKit endpoint has no router to hang a login check on. The checks are:
//   - hooks.server.ts's `handle`, which runs before every request. It usually only fills event.locals
//     (locals.session, locals.user) for the handlers to read. It guards the endpoints under it only when it
//     turns callers away itself: `if (!event.locals.user) redirect(303, '/login')`, a 401 for a missing bearer
//     token. When that applies to some paths only, only those endpoints count.
//   - the handler: `if (!locals.session) error(401)`, `requireUser(event)`, a bearer token or API key,
//     a webhook's signature, or a helper that does one of these (read one or two levels down, in the file or
//     in the project file it was imported from). A check inside a helper counts: that's how most apps share one.
//
// Nothing here widens what counts as a check beyond what the code does: reading locals.user without turning
// anyone away, a helper named verify-something that only builds a response, or words in a comment don't count.

const REJECT = /\b40[13]\b|\bUnauthori[sz]ed\b|\bForbidden\b|(?<![\w$.])redirect\s*\(|(?<![\w$.])error\s*\(\s*40[13]\b|(?<![\w$.])fail\s*\(\s*40[13]\b/;
const LOCALS_USER = /\blocals\s*\.\s*(?:user|session|userId|auth|account|member|admin|principal|identity|viewer|staff|tenant|org)\b|\blocals\s*\.\s*(?:auth|getSession|safeGetSession|validateSession|getUser)\s*\(/;
const SESSION_CALL = /(?<![\w$.])(?:getSession|safeGetSession|validateSession|validateRequest|getAuth|currentUser)\s*\(|\bauth\s*\.\s*api\s*\.\s*getSession\s*\(|\blocals\s*\.\s*(?:auth|safeGetSession|validateSession|getSession)\s*\(/;
// requireUser(event), assertAdmin(locals), authorizeRequest(…), verifyWebhookSignature(…): a call named for a check
const NAMED_CHECK = /(?<![\w$.])(?:require|assert|ensure|authenticate|authorize|verify|check|validate)(?=[A-Z_])\w*?(?:User|Auth|Session|Admin|Staff|Member|Owner|Login|Role|Permission|Token|Signature|Hmac|Webhook|Secret|Bearer|Caller|Access|Account|Key)\w*\s*\(/;
const HEADER_CHECK = /\bheaders\s*\.\s*get\s*\(\s*["'`](?:authorization|x-api-key|x-[\w-]*(?:token|key|secret|signature)[\w-]*)["'`]\s*\)|\bh\s*\.\s*get\s*\(\s*["'`]x-[\w-]*(?:token|key|secret|signature)[\w-]*["'`]\s*\)/i;
const DIGEST_CHECK = /timingSafeEqual|safeCompare|crypto\s*\.\s*subtle\s*\.\s*verify|\bcreateHmac\s*\(|\bwebhooks?\s*\.\s*(?:verify|constructEvent)\w*\s*\(|constructEvent(?:Async)?\s*\(/;

/**
 * Does this code check who is calling? `inline` is health.mjs's own pattern for it (a token header, a verify*()
 * call, a 401 answer…); the rest is SvelteKit's: event.locals, and calls named for a check.
 */
export function checksCaller(text, inline) {
  if (inline?.test(text) || NAMED_CHECK.test(text) || HEADER_CHECK.test(text) || DIGEST_CHECK.test(text)) return true;
  if (SESSION_CALL.test(text)) return true;
  return LOCALS_USER.test(text) && REJECT.test(text);
}

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\'"`])\/\/[^\n]*/g, (m, pre) => pre + ' '.repeat(m.length - pre.length));

/** The text of a function or constant a file defines, up to the next top-level declaration (at most 150 lines), or ''. */
function definition(src, name) {
  const re = new RegExp(`(?:^|\\n)[ \\t]*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?(?:function\\*?\\s+${name.replace(/\$/g, '\\$')}\\b|(?:const|let|var)\\s+${name.replace(/\$/g, '\\$')}\\b)`);
  const m = re.exec(src);
  if (!m) return '';
  const rest = src.slice(m.index + m[0].length);
  const next = /\n(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\b|const\b|let\b|class\b|type\b|interface\b|enum\b)/.exec(rest);
  return rest.slice(0, Math.min(next ? next.index : rest.length, 12000)).split('\n').slice(0, 150).join('\n');
}

const calledNames = (text) => {
  const names = new Set();
  for (const m of text.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)) names.add(m[1]);
  return names;
};
const SKIP_CALLS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'await', 'async', 'typeof', 'new', 'import', 'require', 'Promise', 'String', 'Number', 'Boolean', 'Array', 'Object', 'JSON', 'Error', 'Response', 'Request', 'Headers', 'URL', 'Date', 'Math', 'json', 'error', 'redirect', 'fail', 'text', 'satisfies']);

/** What a route's hooks.server file does about callers, or null when `handle` only fills in event.locals. */
function hooksGuard(src) {
  const text = stripComments(src);
  const patterns = [
    /!\s*(?:event\s*\.\s*)?locals\s*\.\s*\w+|\blocals\s*\.\s*\w+\s*(?:===?|==)\s*(?:null|undefined)|!\s*(?:session|user)\b/g,
    /headers\s*\.\s*get\s*\(\s*["'`]authorization["'`]\s*\)|\bbearer\b/gi,
  ];
  for (const re of patterns) for (const m of text.matchAll(re)) {
    // the rejection has to come before the request is let through, not from some later, unrelated redirect
    const after = text.slice(m.index, m.index + 500).split(/\bresolve\s*\(/)[0];
    if (!/(?:^|[^\w$.])(?:redirect\s*\(|error\s*\(\s*40[13]\b)|status\s*:\s*40[13]\b|new\s+Response\s*\([^)]{0,200}\b40[13]\b/.test(after)) continue;
    const line = text.slice(0, m.index).split('\n').length;
    // a check on some paths only: guard what those paths cover (and nothing, when they can't be read)
    const before = text.slice(Math.max(0, m.index - 700), m.index);
    const scoped = /pathname|routeId|\burl\b|\bpath\b/.test(before) && /\bif\s*\(/.test(before);
    if (!scoped) return { line, prefixes: null };
    // paths that are let through before the check (or tested with `!`) are the ones it does NOT cover: say nothing about the rest
    if (/!\s*[\w$.()]*(?:startsWith|includes|test)\s*\(|!==?\s*["'`]\/|return\s+(?:await\s+)?resolve\s*\(/.test(before)) return { line, prefixes: [] };
    const prefixes = new Set();
    for (const p of before.matchAll(/startsWith\s*\(\s*["'`](\/[^"'`]*)["'`]|[!=]==?\s*["'`](\/[^"'`]*)["'`]|\^\s*\\?\/([\w-]+)/g)) prefixes.add(p[1] || p[2] || '/' + p[3]);
    if (prefixes.size) return { line, prefixes: [...prefixes] };
  }
  return null;
}

/**
 * Health's verdict on each SvelteKit endpoint, and the hooks.server.ts checks that cover whole apps.
 * @param routes  the scan's routes
 * @param files   the scan's files
 * @param edges   the scan's import edges ({ from, to, names })
 * @param read    (path) => file text
 * @param patterns { inline, signature, publicResponse }: health.mjs's own patterns for a check, a signature check, a cacheable answer
 * @returns { findings: Map(`${file}|${line}|${method}|${path}` → record), guards: [{ framework, name, file, line, dir, prefixes }] }
 */
export function svelteKitHealth({ routes, files, edges, read, patterns }) {
  const findings = new Map();
  const guards = [];
  const mine = routes.filter((r) => r.framework === 'sveltekit');
  if (!mine.length) return { findings, guards };
  const text = new Map();
  const code = (p) => { if (!text.has(p)) text.set(p, stripComments(read(p) || '')); return text.get(p); };
  const importsOf = new Map();
  for (const e of edges || []) { if (!importsOf.has(e.from)) importsOf.set(e.from, []); importsOf.get(e.from).push(e); }

  for (const f of files) {
    const m = /^(.*?)\/?src\/hooks\.server\.(?:ts|js|mts|mjs)$/.exec(f.path);
    if (!m) continue;
    const g = hooksGuard(read(f.path) || '');
    if (g) guards.push({ framework: 'sveltekit', name: 'handle', file: f.path, line: g.line, dir: m[1] ? m[1] + '/' : '', prefixes: g.prefixes });
  }

  /** Does a call named `name` made in `file` end up checking the caller? Looks in the file, then where it was imported from. */
  const helperChecks = (name, file, depth, seen) => {
    const key = `${file}|${name}`;
    if (seen.has(key) || depth > 2) return null;
    seen.add(key);
    const here = definition(code(file), name);
    const found = [];
    if (here) found.push({ file, body: here });
    else for (const e of importsOf.get(file) || []) {
      if ((e.names || []).includes(name)) {
        const body = definition(code(e.to), name);
        if (body) found.push({ file: e.to, body });
      }
    }
    for (const { file: at, body } of found) {
      if (checksCaller(body, patterns.inline)) return { name, signed: patterns.signature.test(body) };
      for (const next of calledNames(body)) {
        if (SKIP_CALLS.has(next) || next === name) continue;
        const deeper = helperChecks(next, at, depth + 1, seen);
        if (deeper) return { name, signed: deeper.signed || patterns.signature.test(body) };
      }
    }
    return null;
  };

  const byFile = new Map();
  for (const r of mine) { if (!byFile.has(r.file)) byFile.set(r.file, []); byFile.get(r.file).push(r); }
  for (const [file, list] of byFile) {
    const src = code(file);
    const lines = src.split('\n');
    const lineStarts = list.map((r) => r.line).sort((a, b) => a - b);
    for (const r of list) {
      const rec = { k: 'route', line: r.line, method: r.method, fn: r.handler || r.method, sveltekit: true };
      const next = lineStarts.find((l) => l > r.line) || lines.length + 1;
      const head = lines[r.line - 1] || '';
      // `export { handler as POST }` points at the export line, the code is elsewhere in the file
      // a handler ends where the next top-level declaration starts, so a helper written below it is not its own check
      let end = Math.min(next - 1, r.line + 399);
      for (let k = r.line; k < end; k++) if (/^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\b|const\b|let\b|class\b)/.test(lines[k])) { end = k; break; }
      const body = /^\s*export\s*\{/.test(head) ? src : lines.slice(r.line - 1, end).join('\n');
      const own = checksCaller(body, patterns.inline);
      let via = own, guard = null, signed = patterns.signature.test(body);
      const seen = new Set();
      if (!own || !signed) {
        for (const name of calledNames(body)) {
          if (SKIP_CALLS.has(name)) continue;
          const h = helperChecks(name, file, 0, seen);
          if (!h) continue;
          if (!via) { via = true; guard = h.name; }
          if (h.signed) signed = true;
        }
      }
      if (via) { rec.via = 'inline'; if (guard) rec.guard = guard; }
      if (signed) rec.signed = true;
      // pages and endpoints that only read: whether there's anything private in them is judged like a Next.js GET
      if (r.method === 'GET') rec.nextGet = true;
      if (r.prerender || patterns.publicResponse.test(body)) rec.publicResponse = true;
      findings.set(`${r.file}|${r.line}|${r.method}|${r.path}`, rec);
    }
  }
  return { findings, guards };
}

/** Does an app-wide hooks check from svelteKitHealth cover this endpoint? */
export const coversRoute = (g, r) => g.framework === 'sveltekit' && r.f.startsWith(g.dir) && (!g.prefixes || g.prefixes.some((p) => r.p === p || r.p.startsWith(p.replace(/\/$/, '') + '/')));
