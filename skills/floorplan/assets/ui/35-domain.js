// Domain and infrastructure boards, for projects that use Alchemy (alchemy.run).
//   Domain board: what graph.domain lists (@alchemy.run/domain models), laid out as lanes, aggregate → command →
//   event → rejection, with a details column for the doc comment, stated rules, input fields and where it's declared.
//   Infrastructure board: what graph.infra.alchemy lists (alchemy.run.ts), as resource → binding → files that read it.
// Each button shows only when the data exists. Data comes from scripts/lib/alchemy.mjs; this talks to the viewer
// only through window.Floorplan.
(() => {
  const SC = window.Floorplan;
  if (!SC) return;
  const { h, hk } = SC;
  const G = SC.graph;
  const str = (x) => (typeof x === 'string' ? x : '');
  const list = (x) => (Array.isArray(x) ? x : []);

  const elements = list(G.domain && G.domain.elements).filter((e) => e && str(e.name) && str(e.kind));
  const models = list(G.domain && G.domain.models).filter((m) => m && str(m.name));
  const stacks = list(G.infra && G.infra.alchemy).filter((s) => s && str(s.file) && (list(s.resources).length || list(s.bindings).length));
  if (!elements.length && !stacks.length) return;

  SC.icons.domain = '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="8.5" y="14" width="7" height="7" rx="1.5"/><path d="M6.5 10v2.5h11V10M12 12.5V14"/>';

  const style = document.createElement('style');
  style.textContent = `
#dm { position: fixed; inset: 0; z-index: 44; display: none; background: var(--scrim-2); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); padding: 16px; }
#dm.open { display: block; animation: fadeIn .2s var(--ease); }
#dm .dm-box { height: 100%; display: flex; flex-direction: column; border-radius: var(--r-panel); background: var(--modal-bg, var(--elev)); box-shadow: var(--shadow-float); overflow: hidden; }
#dm .dm-top { display: flex; align-items: center; gap: 10px; padding: 16px 20px 10px; flex-wrap: wrap; }
#dm .dm-top h2 { margin: 0; font-size: 17px; font-weight: 600; letter-spacing: -.015em; color: var(--text); }
#dm .dm-sub { color: var(--text-3); font-size: 12.5px; flex: 1 1 260px; min-width: 0; }
#dm .dm-tabs { display: flex; gap: 4px; padding: 0 20px 8px; flex-wrap: wrap; }
#dm .dm-tabs .btn { height: 30px; font-size: 12.5px; }
#dm .dm-tabs .btn.on { background: rgba(var(--ink), .1); color: var(--text); }
#dm .dm-main { flex: 1; min-height: 0; display: flex; border-top: 1px solid var(--hair); }
#dm .dm-scroll:focus { outline: none; }
#dm .dm-scroll { flex: 1; min-width: 0; overflow: auto; padding: 14px 20px 24px; overscroll-behavior: contain; }
#dm .dm-side { width: 340px; flex: none; overflow: auto; padding: 16px 18px 24px; border-left: 1px solid var(--hair); font-size: 13px; line-height: 1.55; color: var(--text-2); overscroll-behavior: contain; }
#dm .dm-grid { display: grid; grid-template-columns: repeat(var(--cols, 4), minmax(170px, 1fr)); gap: 8px 14px; min-width: calc(var(--cols, 4) * 184px); align-items: start; }
#dm .dm-lane { position: sticky; top: -14px; z-index: 1; padding: 6px 2px; background: var(--modal-bg, var(--elev)); }
#dm .dm-lane b { display: block; font-size: 11.5px; font-weight: 600; letter-spacing: .02em; color: var(--text-2); }
#dm .dm-lane span { display: block; font-size: 11.5px; color: var(--text-3); }
#dm .dm-sec { grid-column: 1 / -1; margin: 14px 0 0; padding-top: 10px; border-top: 1px solid var(--hair); font-size: 12.5px; color: var(--text-3); }
#dm .dm-sec b { color: var(--text-2); font-weight: 600; }
#dm .dm-cell { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
#dm .dm-card { text-align: left; border: 0; border-radius: 14px; padding: 9px 12px; background: rgba(var(--ink), .05); color: var(--text); cursor: pointer; font: inherit; font-size: 13px; line-height: 1.35; box-shadow: inset 3px 0 0 var(--k, var(--text-4)); transition: background .15s var(--ease), box-shadow .15s var(--ease); min-width: 0; }
#dm .dm-card:hover { background: rgba(var(--ink), .09); }
#dm .dm-card b { display: block; font-weight: 500; overflow-wrap: anywhere; }
#dm .dm-card span { display: block; font-size: 11.5px; color: var(--text-3); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#dm .dm-card.rel { background: rgba(var(--ink), .1); }
#dm .dm-card.on { background: rgba(var(--ink), .14); box-shadow: inset 3px 0 0 var(--k, var(--text-4)), 0 0 0 1.5px var(--k, var(--text-3)); }
#dm .dm-grid.has-sel .dm-card:not(.on):not(.rel) { opacity: .45; }
#dm .dm-more { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 6px; }
#dm .dm-more .dm-card { max-width: 260px; }
#dm .dm-empty { color: var(--text-3); padding: 24px 4px; }
#dm .dm-side h3 { margin: 0 0 2px; font-size: 15px; font-weight: 600; color: var(--text); overflow-wrap: anywhere; }
#dm .dm-side .dm-k { font-size: 11.5px; font-weight: 600; letter-spacing: .02em; }
#dm .dm-side h4 { margin: 16px 0 6px; font-size: 11.5px; font-weight: 600; letter-spacing: .02em; color: var(--text-3); }
#dm .dm-side p { margin: 8px 0 0; }
#dm .dm-side .dm-li { display: block; width: 100%; text-align: left; border: 0; background: none; color: var(--text); font: inherit; padding: 5px 8px; margin: 0 -8px; border-radius: 10px; cursor: pointer; overflow-wrap: anywhere; }
#dm .dm-side button.dm-li:hover { background: rgba(var(--ink), .07); }
#dm .dm-side .dm-li small { color: var(--text-3); font-size: 11.5px; margin-right: 6px; }
#dm .dm-side .dm-li.mono, #dm .dm-side .mono { font-family: var(--mono); font-size: 12px; }
#dm .dm-side .dm-acts { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 12px; }
#dm .dm-side .dm-acts .btn { height: 30px; font-size: 12.5px; }
@media (max-width: 760px) { #dm .dm-main { flex-direction: column; } #dm .dm-side { width: auto; border-left: 0; border-top: 1px solid var(--hair); max-height: 45%; } }
`;
  document.head.appendChild(style);

  // ---------- the overlay both boards share ----------
  const root = document.createElement('div');
  root.id = 'dm';
  root.innerHTML = '<div class="dm-box" role="dialog" aria-modal="true"></div>';
  document.body.appendChild(root);
  const box = root.firstChild;
  const close = () => root.classList.remove('open');
  root.addEventListener('mousedown', (ev) => { if (ev.target === root) close(); });
  // the viewer's own shortcuts (Backspace, F, P, +, -) stay out of the way while a board is open
  root.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Escape') close(); });
  const shell = ({ title, sub, tabs = '' }) => {
    box.innerHTML = `<div class="dm-top"><h2>${h(title)}</h2><div class="dm-sub">${h(sub)}</div><button class="btn icon" data-dm-x title="Close" aria-label="Close">${SC.iconI('x')}</button></div>${tabs}<div class="dm-main"><div class="dm-scroll"></div><div class="dm-side"></div></div>`;
    box.querySelector('[data-dm-x]').onclick = close;
    root.classList.add('open');
    box.querySelector('.dm-scroll').tabIndex = -1;
    box.querySelector('.dm-scroll').focus({ preventScroll: true });
    return { grid: box.querySelector('.dm-scroll'), side: box.querySelector('.dm-side') };
  };
  // the details column is rebuilt on each click, which drops focus from the button clicked; Escape must still reach the board
  const keepFocus = (grid) => { if (!root.contains(document.activeElement)) grid.focus({ preventScroll: true }); };
  const fileActions = (file, line) => {
    const url = SC.editorUrl && SC.editorUrl(file, line);
    return `<div class="dm-acts">${url ? `<a class="btn soft" href="${hk(url)}">${SC.iconI('open')}Open in editor</a>` : ''}${SC.exists('f:' + file) ? `<button class="btn soft" data-dm-map="${hk(file)}">${SC.iconI('file')}Show on the map</button>` : ''}</div>`;
  };
  const bindActions = (el) => el.querySelectorAll('[data-dm-map]').forEach((b) => b.onclick = () => { close(); SC.reveal('f:' + b.dataset.dmMap); });
  const where = (file, line) => `<h4>Declared in</h4><div class="mono">${h(file)}${line ? ':' + h(String(line)) : ''}</div>${fileActions(file, line)}`;

  // ---------- domain board ----------
  const KIND = {
    Aggregate: ['Aggregate', 'What the rules protect', '#8fb8ff'],
    Command: ['Command', 'What can be asked for', '#f0c36b'],
    Event: ['Event', 'What happened', '#6fd7a8'],
    Rejection: ['Rejection', 'Why it was refused', '#f28b8b'],
  };
  const OTHER = { Model: 'Models', View: 'Views', Projection: 'Projections', Stream: 'Streams', Policy: 'Policies', Saga: 'Sagas', Query: 'Queries', Decision: 'Decisions', Api: 'APIs' };
  const RULE = { invariant: 'Always true', transition: 'Allowed change', sometimes: 'Can happen', always: 'Always', decides: 'Decides', evolves: 'Updates' };
  const REL = { aggregates: 'Aggregates', commands: 'Commands', events: 'Raises', rejects: 'Can be refused with', views: 'Views', policies: 'Policies', decisions: 'Decisions', projections: 'Projections', streams: 'Streams', sagas: 'Sagas', queries: 'Queries', from: 'Built from', model: 'Part of', key: 'Keyed by', on: 'Reacts to' };
  const colorOfKind = (k) => (KIND[k] ? KIND[k][2] : 'var(--text-3)');
  const byName = new Map(elements.map((e) => [e.name, e]));
  const relsOf = (e) => list(e.rels).filter((r) => Array.isArray(r) && byName.has(r[1]));
  const usedBy = new Map();
  for (const e of elements) for (const [rel, n] of relsOf(e)) { if (!usedBy.has(n)) usedBy.set(n, []); usedBy.get(n).push([rel, e.name]); }
  const targets = (e, ...rels) => [...new Set(relsOf(e).filter(([r]) => rels.includes(r)).map(([, n]) => n))].map((n) => byName.get(n));

  let tab = 0, picked = null;

  const card = (e, extra = '') => `<button class="dm-card" data-n="${hk(e.name)}" style="--k:${colorOfKind(e.kind)}" title="${hk(str(e.doc))}"><b>${h(str(e.label) || e.name)}</b>${extra ? `<span>${h(extra)}</span>` : ''}</button>`;

  function domainBoard() {
    const model = models.length ? models[Math.min(tab, models.length - 1)] : null;
    const members = model ? new Set([model.name, ...list(model.members)]) : null;
    const els = members ? elements.filter((e) => members.has(e.name)) : elements;
    const inView = new Set(els.map((e) => e.name));
    const only = (arr) => arr.filter((e) => inView.has(e.name));
    const tabs = models.length > 1 ? `<div class="dm-tabs">${models.map((m, i) => `<button class="btn${i === tab ? ' on' : ''}" data-dm-tab="${i}">${h(m.name)}</button>`).join('')}</div>` : '';
    const counts = (k) => els.filter((e) => e.kind === k).length;
    const sub = `${model ? model.name + ': ' : ''}${counts('Aggregate')} aggregate${counts('Aggregate') === 1 ? '' : 's'}, ${counts('Command')} command${counts('Command') === 1 ? '' : 's'}, ${counts('Event')} event${counts('Event') === 1 ? '' : 's'}, ${counts('Rejection')} rejection${counts('Rejection') === 1 ? '' : 's'}. Click one to see its rules and where it is declared.`;
    const { grid, side } = shell({ title: 'Domain model', sub, tabs });
    box.querySelectorAll('[data-dm-tab]').forEach((b) => b.onclick = () => { tab = +b.dataset.dmTab; picked = null; domainBoard(); });

    const used = new Set();
    let html = `<div class="dm-grid" style="--cols:4">${Object.entries(KIND).map(([k, [name, what]]) => `<div class="dm-lane"><b>${h(name)}</b><span>${h(what)}</span></div>`).join('')}`;
    const rows = (agg, cmds) => {
      // one row per command: the aggregate on the first, then the command, the events it raises and the rejections it can end in
      const out = [];
      (cmds.length ? cmds : [null]).forEach((c, i) => {
        const ev = c ? only(targets(c, 'events')) : [], rj = c ? only(targets(c, 'rejects')) : [];
        for (const x of [agg, c, ...ev, ...rj]) if (x) used.add(x.name);
        out.push(`<div class="dm-cell">${agg && i === 0 ? card(agg) : ''}</div><div class="dm-cell">${c ? card(c) : ''}</div><div class="dm-cell">${ev.map((x) => card(x)).join('')}</div><div class="dm-cell">${rj.map((x) => card(x)).join('')}</div>`);
      });
      return out.join('');
    };
    for (const agg of els.filter((e) => e.kind === 'Aggregate')) html += rows(agg, only(targets(agg, 'commands')).filter((c) => c.kind === 'Command'));
    const loose = els.filter((e) => e.kind === 'Command' && !used.has(e.name));
    if (loose.length) { html += `<div class="dm-sec"><b>Commands that no aggregate lists</b></div>`; for (const c of loose) html += rows(null, [c]); }
    const strays = els.filter((e) => (e.kind === 'Event' || e.kind === 'Rejection') && !used.has(e.name));
    if (strays.length) {
      html += `<div class="dm-sec"><b>Events and rejections no command lists</b></div>`;
      html += `<div class="dm-cell"></div><div class="dm-cell"></div><div class="dm-cell">${strays.filter((e) => e.kind === 'Event').map((x) => card(x)).join('')}</div><div class="dm-cell">${strays.filter((e) => e.kind === 'Rejection').map((x) => card(x)).join('')}</div>`;
    }
    for (const [kind, plural] of Object.entries(OTHER)) {
      const some = els.filter((e) => e.kind === kind);
      if (some.length) html += `<div class="dm-sec"><b>${h(plural)}</b></div><div class="dm-more">${some.map((x) => card(x)).join('')}</div>`;
    }
    html += '</div>';
    if (!els.length) html = '<div class="dm-empty">Nothing is declared in this model.</div>';
    grid.innerHTML = html;
    grid.querySelectorAll('.dm-card').forEach((c) => c.onclick = () => pick(c.dataset.n, grid, side));
    if (picked && inView.has(picked)) pick(picked, grid, side); else detailEmpty(side);
  }

  function detailEmpty(side) {
    side.innerHTML = '<div class="dm-empty">Pick a command, event or rejection to see what it says, the rules around it and the file it comes from.</div>';
  }

  function pick(name, grid, side) {
    const e = byName.get(name);
    if (!e) return;
    picked = name;
    const outgoing = relsOf(e).map(([rel, n]) => [rel, n]);
    const incoming = (usedBy.get(name) || []).filter(([rel]) => !['model'].includes(rel));
    const near = new Set([...outgoing.map(([, n]) => n), ...incoming.map(([, n]) => n)]);
    const g = grid.querySelector('.dm-grid');
    if (g) {
      g.classList.add('has-sel');
      g.querySelectorAll('.dm-card').forEach((c) => { c.classList.toggle('on', c.dataset.n === name); c.classList.toggle('rel', c.dataset.n !== name && near.has(c.dataset.n)); });
    }
    const link = (n, small) => `<button class="dm-li" data-n="${hk(n)}"><small>${h(small)}</small>${h(str(byName.get(n).label) || n)}</button>`;
    const groups = (pairs, labelOf) => [...new Set(pairs.map(([r]) => r))].map((r) => `<h4>${h(labelOf(r))}</h4>${pairs.filter(([x]) => x === r).map(([, n]) => link(n, byName.get(n).kind)).join('')}`).join('');
    const rules = list(e.rules).filter((r) => r && str(r.name));
    const fields = list(e.fields).filter((f) => str(f));
    side.innerHTML = `<div class="dm-k" style="color:${colorOfKind(e.kind)}">${h(e.kind)}</div><h3>${h(str(e.label) || e.name)}</h3>${str(e.label) && e.label !== e.name ? `<div class="mono">${h(e.name)}</div>` : ''}
      ${e.doc ? `<p>${h(e.doc)}</p>` : `<p style="color:var(--text-3)">No description in the code. A doc comment above the declaration would show up here.</p>`}
      ${groups(outgoing, (r) => REL[r] || r)}
      ${groups(incoming, (r) => 'Listed by')}
      ${rules.length ? `<h4>Rules it states</h4>${rules.map((r) => `<div class="dm-li"><small>${h(RULE[r.kind] || r.kind)}</small>${h(r.name)}</div>`).join('')}` : ''}
      ${fields.length ? `<h4>Fields it takes</h4>${fields.map((f) => `<div class="dm-li mono">${h(f)}</div>`).join('')}` : ''}
      ${where(str(e.file), e.line)}`;
    side.querySelectorAll('button.dm-li[data-n]').forEach((b) => b.onclick = () => pick(b.dataset.n, grid, side));
    bindActions(side);
    keepFocus(grid);
  }

  if (elements.length) {
    const b = SC.addHeaderButton({ id: 'btn-domain', label: 'Domain', icon: 'domain', title: 'The domain model: aggregates, commands, events and rejections', onClick: () => domainBoard() });
    const n = document.createElement('span'); n.className = 'badge'; n.textContent = String(elements.length); b.appendChild(n);
  }

  // ---------- infrastructure board ----------
  const BIND = { R2: 'File storage (R2)', D1: 'Database (D1)', KV: 'Key-value store (KV)', DO: 'Durable Object', Email: 'Email', Queue: 'Queue', Vectorize: 'Vector search', AI: 'Workers AI', Hyperdrive: 'Database connection (Hyperdrive)' };
  const resKey = (r) => `${r.kind} ${r.name}`.trim();
  let stackIx = 0, infraPicked = null;

  function infraBoard() {
    const s = stacks[Math.min(stackIx, stacks.length - 1)];
    const resources = list(s.resources).filter((r) => r && str(r.kind));
    const bindings = list(s.bindings).filter((b) => b && str(b.name));
    const hosts = list(s.hosts).filter(str);
    const tabs = stacks.length > 1 ? `<div class="dm-tabs">${stacks.map((x, i) => `<button class="btn${i === stackIx ? ' on' : ''}" data-dm-tab="${i}">${h(x.file)}</button>`).join('')}</div>` : '';
    const sub = `${s.file}: ${resources.length} resource${resources.length === 1 ? '' : 's'}, ${bindings.length} bound to the Worker${hosts.length ? `, on ${hosts.slice(0, 3).join(', ')}` : ''}. Click one to see what connects to it.`;
    const { grid, side } = shell({ title: 'Infrastructure', sub, tabs });
    box.querySelectorAll('[data-dm-tab]').forEach((b) => b.onclick = () => { stackIx = +b.dataset.dmTab; infraPicked = null; infraBoard(); });

    const byKey = new Map(resources.map((r) => [resKey(r), r]));
    const bound = new Set(bindings.map((b) => b.resource));
    const rc = (r) => `<button class="dm-card" data-r="${hk(resKey(r))}" style="--k:#8fb8ff"><b>${h(r.name || r.kind)}</b><span>${h(r.kind)}${r.lookup ? ' (existing)' : ''}</span></button>`;
    const bc = (b) => `<button class="dm-card" data-b="${hk(b.name)}" style="--k:#f0c36b"><b class="mono">${h(b.name)}</b><span>${h(BIND[b.kind] || b.kind)}</span></button>`;
    const fc = (f) => `<button class="dm-card" data-f="${hk(f)}" style="--k:#6fd7a8"><b>${h(f.split('/').pop())}</b><span>${h(f)}</span></button>`;
    let html = `<div class="dm-grid" style="--cols:3"><div class="dm-lane"><b>Resource</b><span>What the stack sets up</span></div><div class="dm-lane"><b>Binding</b><span>The name the Worker reads it by</span></div><div class="dm-lane"><b>Files</b><span>Code that reads the binding</span></div>`;
    for (const b of bindings) {
      const r = byKey.get(b.resource);
      html += `<div class="dm-cell">${r ? rc(r) : `<div class="dm-card" style="--k:var(--text-4);cursor:default"><b>${h(b.resource || 'Unknown resource')}</b></div>`}</div><div class="dm-cell">${bc(b)}</div><div class="dm-cell">${list(b.files).filter(str).slice(0, 12).map(fc).join('') || '<span class="dm-empty" style="padding:6px 2px">No file reads it</span>'}${list(b.files).length > 12 ? `<span class="dm-empty" style="padding:2px">and ${list(b.files).length - 12} more</span>` : ''}</div>`;
    }
    const rest = resources.filter((r) => !bound.has(resKey(r)));
    if (rest.length) html += `<div class="dm-sec"><b>Set up but not bound to the Worker</b></div><div class="dm-more">${rest.map(rc).join('')}</div>`;
    html += '</div>';
    grid.innerHTML = html;
    const sel = (kind, key) => { infraPicked = [kind, key]; infraPick(s, grid, side, kind, key); };
    grid.querySelectorAll('[data-r]').forEach((c) => c.onclick = () => sel('r', c.dataset.r));
    grid.querySelectorAll('[data-b]').forEach((c) => c.onclick = () => sel('b', c.dataset.b));
    grid.querySelectorAll('[data-f]').forEach((c) => c.onclick = () => sel('f', c.dataset.f));
    if (infraPicked) sel(...infraPicked); else side.innerHTML = '<div class="dm-empty">Pick a resource, a binding or a file to see what connects to it.</div>';
  }

  function infraPick(s, grid, side, kind, key) {
    const bindings = list(s.bindings);
    const resources = list(s.resources);
    const g = grid.querySelector('.dm-grid');
    const rByKey = new Map(resources.map((r) => [resKey(r), r]));
    let html = '', on = [];
    if (kind === 'r') {
      const r = rByKey.get(key);
      if (!r) return;
      const mine = bindings.filter((b) => b.resource === key);
      on = [['r', key], ...mine.map((b) => ['b', b.name]), ...mine.flatMap((b) => list(b.files).map((f) => ['f', f]))];
      html = `<div class="dm-k" style="color:#8fb8ff">Resource</div><h3>${h(r.name || r.kind)}</h3><div class="mono">${h(r.kind)}${r.lookup ? ' (looked up, not created here)' : ''}</div>
        <h4>Bound to the Worker as</h4>${mine.length ? mine.map((b) => `<button class="dm-li mono" data-go-b="${hk(b.name)}">${h(b.name)}</button>`).join('') : '<div class="dm-li" style="color:var(--text-3)">Nothing. The stack sets it up, but the Worker is not given it.</div>'}
        ${where(s.file, r.line)}`;
    } else if (kind === 'b') {
      const b = bindings.find((x) => x.name === key);
      if (!b) return;
      const files = list(b.files).filter(str);
      on = [['b', key], ['r', b.resource], ...files.map((f) => ['f', f])];
      html = `<div class="dm-k" style="color:#f0c36b">Binding</div><h3 class="mono">${h(b.name)}</h3><div>${h(BIND[b.kind] || b.kind)}</div>
        <h4>Points at</h4>${rByKey.has(b.resource) ? `<button class="dm-li" data-go-r="${hk(b.resource)}">${h(b.resource)}</button>` : `<div class="dm-li">${h(b.resource)}</div>`}
        <h4>Read by</h4>${files.length ? files.map((f) => `<button class="dm-li mono" data-go-f="${hk(f)}">${h(f)}</button>`).join('') : '<div class="dm-li" style="color:var(--text-3)">No file reads it.</div>'}
        ${where(s.file, (rByKey.get(b.resource) || {}).line)}`;
    } else {
      const mine = bindings.filter((b) => list(b.files).includes(key));
      on = [['f', key], ...mine.flatMap((b) => [['b', b.name], ['r', b.resource]])];
      html = `<div class="dm-k" style="color:#6fd7a8">File</div><h3>${h(key.split('/').pop())}</h3><div class="mono">${h(key)}</div>
        <h4>Reads</h4>${mine.map((b) => `<button class="dm-li" data-go-b="${hk(b.name)}"><small>${h(BIND[b.kind] || b.kind)}</small><span class="mono">${h(b.name)}</span></button>`).join('')}
        <h4>Open</h4>${fileActions(key, 1)}`;
    }
    side.innerHTML = html;
    if (g) {
      g.classList.add('has-sel');
      const same = (c, [k, v]) => (k === 'r' ? c.dataset.r : k === 'b' ? c.dataset.b : c.dataset.f) === v;
      g.querySelectorAll('.dm-card').forEach((c) => {
        const me = same(c, [kind, key]);
        c.classList.toggle('on', me);
        c.classList.toggle('rel', !me && on.some((o) => same(c, o)));
      });
    }
    const jump = (attr, k) => side.querySelectorAll(`[${attr}]`).forEach((b) => b.onclick = () => { infraPicked = [k, b.getAttribute(attr)]; infraPick(s, grid, side, k, b.getAttribute(attr)); });
    jump('data-go-b', 'b'); jump('data-go-r', 'r'); jump('data-go-f', 'f');
    bindActions(side);
    keepFocus(grid);
  }

  if (stacks.length) {
    const b = SC.addHeaderButton({ id: 'btn-infra', label: 'Infrastructure', icon: 'infra', title: 'What alchemy.run.ts sets up, what it binds to the Worker, and the files that read each binding', onClick: () => infraBoard() });
    const n = document.createElement('span'); n.className = 'badge'; n.textContent = String(stacks.reduce((a, x) => a + list(x.resources).length, 0)); b.appendChild(n);
  }
})();
