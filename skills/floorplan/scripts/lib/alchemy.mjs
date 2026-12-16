// Alchemy (alchemy.run), read as text and never run:
//   - alchemy.run.ts: the infrastructure a stack declares (`yield* Cloudflare.R2.Bucket('Status', …)`), which
//     of it is bound to the Worker under which name (`env: { STATUS: statusBucket }`), and the hostnames it names.
//     Those bindings are what sveltekit.mjs looks for in `platform.env`, even where no wrangler config says so.
//   - @alchemy.run/domain: a domain model, `class Estate extends Domain.Model('Estate', { aggregates: [EstatePlan] })`,
//     its aggregates, commands (with the events they raise and the rejections they can end in), views, policies,
//     decisions and APIs, and the rules each aggregate states (invariants, transitions, "sometimes" properties).
import { callArgs } from './common.mjs';

const ALCHEMY_FILE = /(?:^|\/)alchemy\.run\.(?:ts|mts|js|mjs)$/;
export const isAlchemyStack = (p) => ALCHEMY_FILE.test(p);

const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\'"`])\/\/[^\n]*/g, (m, pre) => pre + ' '.repeat(m.length - pre.length));
const lineAt = (src, i) => src.slice(0, i).split('\n').length;

/** Binding kinds, by the resource that is bound. */
const BINDING_OF = [
  [/^R2\.Bucket$/, 'R2'], [/^D1\.Database$/, 'D1'], [/^KV\.Namespace$/, 'KV'], [/^DurableObject(?:\.|$)/, 'DO'], [/^Email\.SendEmail$/, 'Email'],
  [/^Queue(?:s)?\.Queue$|^Queue$/, 'Queue'], [/^Vectorize\./, 'Vectorize'], [/^Ai\b|^AI\b/, 'AI'], [/^Hyperdrive\./, 'Hyperdrive'],
];
const bindingKind = (kind) => BINDING_OF.find(([re]) => re.test(kind))?.[1] || null;

/**
 * What an Alchemy stack file declares.
 * @returns { resources: [{ kind, name, line, lookup }], bindings: [{ name, kind, resource }], hosts: [string] }
 */
export function alchemyStack(src) {
  const code = stripComments(src);
  const resources = [];
  const byVar = new Map();
  const re = /(?:\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:[^;\n]{0,120}?\?\s*)?(?:yield\*\s*)?)?\bCloudflare\.([A-Z]\w*(?:\.[A-Za-z]\w*)*)\(\s*(?:(["'`])([^"'`\n]*)\3)?/g;
  for (const m of code.matchAll(re)) {
    let kind = m[2];
    const lookup = /\.lookup$/.test(kind);
    if (lookup) kind = kind.replace(/\.lookup$/, '');
    if (/^(?:providers|state)$/.test(kind) || /^Workers\.VersionMetadata$/.test(kind)) continue;
    const res = { kind, name: m[4] || m[1] || '', line: lineAt(code, m.index), ...(lookup ? { lookup: true } : {}) };
    resources.push(res);
    if (m[1]) byVar.set(m[1], res);
  }
  const bindings = [];
  const seen = new Set();
  for (const m of code.matchAll(/(?<![\w$.])([A-Z][A-Z0-9_]{1,40})\s*:\s*(?:([A-Za-z_$][\w$]*)(?=\s*[,}\n])|Cloudflare\.([A-Z]\w*(?:\.[A-Za-z]\w*)*)\(\s*(?:(["'`])([^"'`\n]*)\4)?)/g)) {
    const res = m[2] ? byVar.get(m[2]) : resources.find((r) => r.kind === m[3].replace(/\.lookup$/, '') && (!m[5] || r.name === m[5]));
    const kind = res && bindingKind(res.kind);
    if (!kind || seen.has(m[1])) continue;
    seen.add(m[1]);
    bindings.push({ name: m[1], kind, resource: `${res.kind} ${res.name}`.trim() });
  }
  const hosts = new Set();
  for (const m of code.matchAll(/\b(?:zone|host|hostname|domain)\w*\s*[:=]\s*["'`]([a-z0-9-]+(?:\.[a-z0-9-]+)+)["'`]|\b[A-Z_]*(?:DOMAIN|HOST)[A-Z_]*\s*=\s*["'`]([a-z0-9-]+(?:\.[a-z0-9-]+)+)["'`]/gi)) hosts.add((m[1] || m[2]).toLowerCase());
  return { resources, bindings, hosts: [...hosts] };
}

/** Alchemy stacks among the scanned files: [{ file, resources, bindings, hosts }]. */
export function alchemyInfra(files, read) {
  const out = [];
  for (const f of files) {
    if (!ALCHEMY_FILE.test(f.path) || f.tooLarge) continue;
    const src = read(f.path);
    if (!/\balchemy\b/i.test(src)) continue;
    const s = alchemyStack(src);
    if (s.resources.length || s.bindings.length) out.push({ file: f.path, ...s });
  }
  return out;
}

// ---------- the domain model ----------

const KINDS = ['Model', 'Aggregate', 'View', 'Projection', 'Stream', 'Policy', 'Saga', 'Query', 'Decision', 'Api', 'Command', 'Event', 'Rejection'];
const CLASS = new RegExp(`\\bclass\\s+([A-Za-z_$][\\w$]*)\\s+extends\\s+Domain\\.(${KINDS.join('|')})\\s*(?:<[^>()]{0,200}>)?\\(`, 'g');
// properties that point at other declarations, by name or by a string of the name
const RELATIONS = ['aggregates', 'decisions', 'views', 'policies', 'projections', 'streams', 'sagas', 'queries', 'commands', 'events', 'rejects', 'from', 'model', 'key', 'on'];
// properties whose keys are the rules or handlers the declaration states
const RULE_KEYS = { invariants: 'invariant', transitions: 'transition', sometimes: 'sometimes', always: 'always', decide: 'decides', evolve: 'evolves' };

/** The top-level `key: value` pairs of an object literal's text (`{ a: 1, b: [2, 3] }`, or `() => ({ … })`) as [key, value]. */
function props(text) {
  const open = text.indexOf('{');
  if (open < 0) return [];
  const out = [];
  let depth = 0, quote = '', from = open + 1;
  const push = (end) => {
    const part = text.slice(from, end);
    const m = /^\s*(?:async\s+)?(?:["']([\w$-]+)["']|([A-Za-z_$][\w$]*))\s*(?::|\()/.exec(part);
    if (m) out.push([m[1] || m[2], part.slice(m[0].length)]);
  };
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') { depth--; if (depth === 0) { push(i); break; } }
    else if (c === ',' && depth === 1) { push(i); from = i + 1; }
  }
  return out;
}

const names = (value) => [...new Set([...value.matchAll(/(?<![\w$.])([A-Z][\w$]*)\b|["']([A-Za-z][\w-]*)["']/g)].map((m) => m[1] || m[2]))];

/**
 * The domain models declared in the scanned files.
 * @returns { elements: [{ kind, name, label, file, line, doc?, rels: [[rel, name]], rules: [{ kind, name }], fields: [name] }], models: [{ name, members: [name] }] }
 */
export function domainModel(files, read) {
  const elements = [];
  for (const f of files) {
    if (f.category !== 'code' || f.tooLarge || !/^(?:typescript|javascript)$/.test(f.lang)) continue;
    const src = read(f.path);
    if (!/@alchemy\.run\/domain/.test(src)) continue;
    const code = stripComments(src);
    for (const m of code.matchAll(CLASS)) {
      const args = callArgs(code, m.index + m[0].length) || [];
      const label = /^\s*(["'`])([^"'`\n]*)\1/.exec(args[0] || '')?.[2] || m[1];
      const body = props(args[1] || '');
      const rels = [], rules = [], fields = [];
      for (const [key, value] of body) {
        if (RELATIONS.includes(key)) for (const n of names(value.slice(0, 1500))) rels.push([key, n]);
        else if (RULE_KEYS[key]) for (const [rule] of props(value)) rules.push({ kind: RULE_KEYS[key], name: rule });
        else if (key === 'input') for (const [field] of props(value)) fields.push(field);
      }
      const before = src.slice(Math.max(0, m.index - 800), m.index);
      const end = before.lastIndexOf('*/');
      const start = end > 0 ? before.lastIndexOf('/**', end) : -1;
      const lead = start >= 0 && /^\s*(?:export\s+(?:default\s+)?)?$/.test(before.slice(end + 2)) ? before.slice(start + 3, end).replace(/^\s*\*\s?/gm, '').trim().replace(/\s+/g, ' ') : '';
      const doc = lead || /\bdescription\s*:\s*(["'`])([^"'`]*)\1/.exec(args[2] || '')?.[2];
      elements.push({ kind: m[2], name: m[1], label, file: f.path, line: lineAt(code, m.index), ...(doc ? { doc: doc.slice(0, 300) } : {}), rels, rules, fields });
    }
  }
  if (!elements.length) return { elements, models: [] };
  const byName = new Map(elements.map((e) => [e.name, e]));
  const byLabel = new Map(elements.map((e) => [e.label, e]));
  const find = (n) => byName.get(n) || byLabel.get(n) || null;
  for (const e of elements) {
    e.rels = e.rels.map(([rel, n]) => [rel, find(n)?.name]).filter(([, n]) => n && n !== e.name);
    e.rels = e.rels.filter(([rel, n], i) => e.rels.findIndex(([r2, n2]) => r2 === rel && n2 === n) === i);
  }
  // a model's members: what it lists, and what those reach (commands, their events and rejections)
  const models = elements.filter((e) => e.kind === 'Model').map((model) => {
    const members = new Set(), queue = [model.name];
    while (queue.length && members.size < 500) {
      const e = byName.get(queue.shift());
      for (const [, n] of e?.rels || []) if (!members.has(n) && byName.get(n)?.kind !== 'Model') { members.add(n); queue.push(n); }
    }
    return { name: model.name, file: model.file, members: [...members] };
  });
  // an Api names its model; list what it can reach under that model
  for (const api of elements.filter((e) => e.kind === 'Api')) {
    const model = api.rels.find(([rel]) => rel === 'model')?.[1];
    const m = models.find((x) => x.name === model);
    if (m && !m.members.includes(api.name)) m.members.push(api.name);
  }
  return { elements, models };
}
