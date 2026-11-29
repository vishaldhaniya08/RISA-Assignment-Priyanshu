// CampusFest Growth Center — front end (vanilla ES modules, no build step).
import { lineChart, stackedColumns, hBars, compact } from './charts.js';
import { initChat, openChat, askAnalyst } from './chat.js';

// ------------------------------------------------------------------ utilities
export const state = { meta: null, asOf: null, route: [], cache: {} };

export function h(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v; // only ever used with static strings or escaped markdown
    else if (k === 'style') e.setAttribute('style', v);
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

export const fmt = {
  int: (n) => (n === null || n === undefined || Number.isNaN(n) ? '—' : Math.round(n).toLocaleString('en-IN')),
  inr: (n) => (n === null || n === undefined || Number.isNaN(n) ? '—' : `${n < 0 ? '−' : ''}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`),
  pct: (x, d = 1) => (x === null || x === undefined || Number.isNaN(x) ? '—' : `${(x * 100).toFixed(d)}%`),
  ratio: (x) => (x === null || x === undefined ? '—' : x.toFixed(3)),
  date: (d) => (d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—'),
  short: (d) => (d ? new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '—'),
  metric: (v, unit) => (unit === 'pct' ? fmt.pct(v) : unit === 'inr' ? fmt.inr(v) : unit === 'ratio' ? fmt.ratio(v) : fmt.int(v)),
};

export const api = {
  async req(method, path, body, raw = false) {
    const res = await fetch(path, { method, headers: body && !raw ? { 'content-type': 'application/json' } : raw ? { 'content-type': 'application/octet-stream' } : {}, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    if (!res.ok) throw new Error(data?.error || data || `HTTP ${res.status}`);
    return data;
  },
  get: (p) => api.req('GET', p),
  post: (p, b) => api.req('POST', p, b || {}),
  patch: (p, b) => api.req('PATCH', p, b),
  del: (p) => api.req('DELETE', p),
};

export function toast(msg, isErr = false) {
  const t = h('div', { class: `toast${isErr ? ' err' : ''}`, role: 'status', text: msg });
  document.body.append(t);
  setTimeout(() => t.remove(), isErr ? 5000 : 2800);
}

export function modal(title, body, actions = []) {
  const back = h('div', { class: 'modal-back', onclick: (e) => { if (e.target === back) close(); } });
  const close = () => back.remove();
  const foot = h('div', { class: 'modal-foot' }, h('button', { class: 'btn', onclick: close, text: 'Cancel' }), ...actions.map((a) => h('button', { class: `btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}`, text: a.label, onclick: async () => { try { const r = await a.onClick(); if (r !== false) close(); } catch (e) { toast(e.message, true); } } })));
  back.append(h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', { text: title }), body, foot));
  document.body.append(back);
  const first = back.querySelector('input, select, textarea');
  if (first) first.focus();
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
  return close;
}

const CAMPAIGN_COLOR_SLOTS = 8;
export function campaignColor(id) {
  const ids = (state.meta?.campaigns || []).map((c) => c.campaign_id);
  const i = ids.indexOf(id);
  return `var(--s${(i < 0 ? CAMPAIGN_COLOR_SLOTS - 1 : i % CAMPAIGN_COLOR_SLOTS) + 1})`;
}
const campaignName = (id) => state.meta?.campaigns.find((c) => c.campaign_id === id)?.campaign_name || id || '—';
const ownerName = (id) => state.meta?.team.find((t) => t.owner_id === id)?.owner_name || id || '—';

const DECISION = {
  SCALE: { cls: 'good', icon: '▲', label: 'Scale' },
  MAINTAIN: { cls: 'neutral', icon: '●', label: 'Maintain' },
  FIX: { cls: 'warn', icon: '◆', label: 'Fix' },
  STOP: { cls: 'bad', icon: '■', label: 'Stop' },
  INSUFFICIENT_DATA: { cls: 'neutral', icon: '…', label: 'Not enough data' },
  ITERATE: { cls: 'warn', icon: '◆', label: 'Iterate' },
  NO_DATA: { cls: 'neutral', icon: '…', label: 'No data' },
};
export function decisionPill(d) {
  const x = DECISION[d] || DECISION.MAINTAIN;
  return h('span', { class: `pill ${x.cls}` }, h('span', { 'aria-hidden': 'true', text: x.icon }), x.label);
}
function statusPill(s) {
  const map = { on_track: ['good', '▲', 'On track'], at_risk: ['warn', '◆', 'At risk'], off_track: ['bad', '▼', 'Off track'], within_budget: ['good', '✓', 'Within budget'], over_budget_risk: ['bad', '!', 'Over-budget risk'] };
  const m = map[s];
  return m ? h('span', { class: `pill ${m[0]}` }, h('span', { 'aria-hidden': 'true', text: m[1] }), m[2]) : null;
}
function attainmentPill(att) {
  if (att === null || att === undefined) return null;
  return att >= 1 ? h('span', { class: 'pill good' }, '✓ Target met') : att >= 0.9 ? h('span', { class: 'pill warn' }, '◆ Within 10%') : h('span', { class: 'pill bad' }, '▼ Below target');
}
const taskStatusLabel = { todo: 'To do', in_progress: 'In progress', blocked: 'Blocked', done: 'Done' };

// ------------------------------------------------------------------ shell
const PAGES = [
  { id: 'overview', label: 'Overview', icon: '<path d="M3 13h8V3H3zM13 21h8V11h-8zM3 21h8v-6H3zM13 3v6h8V3z"/>' },
  { id: 'funnel', label: 'Funnel', icon: '<path d="M3 4h18l-7 9v6l-4 2v-8z"/>' },
  { id: 'campaigns', label: 'Campaigns', icon: '<path d="M3 11l18-8v18L3 13zM7 13v6"/>' },
  { id: 'decisions', label: 'Decisions', icon: '<path d="M12 3v18M5 8l7-5 7 5M5 16h14"/>' },
  { id: 'tasks', label: 'Tasks', icon: '<path d="M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>' },
  { id: 'data', label: 'Data', icon: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>' },
];

function svgIcon(path) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.8');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.innerHTML = path;
  return s;
}

function presets() {
  const ev = state.meta.event;
  const cov = state.meta.coverage;
  return [
    ['', 'Jump to…'],
    [cov.history_end, `Final data (${fmt.short(cov.history_end)})`],
    [ev.end_date, `Event day 2 (${fmt.short(ev.end_date)})`],
    [shift(ev.start_date, -2), `Registration close (${fmt.short(shift(ev.start_date, -2))})`],
    [shift(ev.start_date, -23), `Mid-campaign (${fmt.short(shift(ev.start_date, -23))})`],
    ['2025-03-15', 'Revised targets (15 Mar)'],
    ['2025-02-15', 'Early campaign (15 Feb)'],
  ];
}
function shift(d, n) { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }

function renderShell() {
  const app = document.getElementById('app');
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' }, PAGES.map((p) => { const a = h('a', { href: `#/${p.id}`, dataset: { page: p.id } }); a.append(svgIcon(p.icon), h('span', { text: p.label })); return a; }));
  const dateInput = h('input', { type: 'date', id: 'asof', value: state.asOf, min: state.meta.coverage.history_start, max: state.meta.coverage.history_end, 'aria-label': 'As-of date', onchange: (e) => setAsOf(e.target.value) });
  const presetSel = h('select', { 'aria-label': 'Jump to date', onchange: (e) => { if (e.target.value) setAsOf(e.target.value); e.target.value = ''; } }, presets().map(([v, l]) => h('option', { value: v, text: l })));
  const themeBtn = h('button', { class: 'btn ghost', title: 'Toggle theme', 'aria-label': 'Toggle dark mode', onclick: toggleTheme, text: '◐' });
  app.replaceChildren(
    h('aside', { class: 'sidebar' },
      h('div', { class: 'brand' }, h('div', { class: 'brand-mark', text: 'CF' }), h('div', {}, h('div', { class: 'brand-name', text: 'Growth Center' }), h('div', { class: 'brand-sub', text: state.meta.event.name }))),
      nav,
      h('div', { class: 'sidebar-foot' },
        h('div', { text: `Data ${fmt.short(state.meta.coverage.history_start)} – ${fmt.short(state.meta.coverage.history_end)}` }),
        h('div', { id: 'dv', text: `Data version ${state.meta.data_version}` }),
        h('div', { text: 'Fictional dataset · IST' }))),
    h('div', { class: 'main' },
      h('header', { class: 'topbar' },
        h('div', { class: 'title' }, h('h1', { id: 'page-title', text: '' }), h('span', { class: 'subtle', id: 'page-sub', text: '' })),
        h('div', { class: 'asof', title: 'All numbers are a snapshot at the end of this day (IST). Nothing after it is used.' }, h('label', { for: 'asof', text: 'As of' }), dateInput, presetSel),
        themeBtn,
        h('button', { class: 'btn ai-btn', onclick: () => openChat(), html: '<span aria-hidden="true">✦</span> Ask the analyst' })),
      h('main', { class: 'view', id: 'view', tabindex: '-1' })),
    h('aside', { class: 'chat', id: 'chat', 'aria-label': 'AI Growth Analyst' }));
  initChat();
}

function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('gc-theme', root.dataset.theme); } catch { /* storage unavailable */ }
  route();
}

export function setAsOf(d) {
  if (!d) return;
  state.asOf = d;
  const input = document.getElementById('asof');
  if (input) input.value = d;
  try { localStorage.setItem('gc-asof', d); } catch { /* storage unavailable */ }
  route();
}

export async function refreshMeta() {
  state.meta = await api.get('/api/meta');
  const dv = document.getElementById('dv');
  if (dv) dv.textContent = `Data version ${state.meta.data_version}`;
}

function setTitle(t, sub) {
  document.getElementById('page-title').textContent = t;
  document.getElementById('page-sub').textContent = sub || '';
  document.title = `${t} · CampusFest Growth Center`;
}

export async function route() {
  const parts = (location.hash.replace(/^#\/?/, '') || 'overview').split('/');
  state.route = parts;
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === parts[0]));
  const view = document.getElementById('view');
  view.replaceChildren(h('div', { class: 'empty', text: 'Loading…' }));
  try {
    const page = { overview: pageOverview, funnel: pageFunnel, campaigns: parts[1] ? () => pageCampaign(parts[1]) : pageCampaigns, decisions: pageDecisions, tasks: pageTasks, data: pageData }[parts[0]] || pageOverview;
    await page(view);
  } catch (e) {
    view.replaceChildren(h('div', { class: 'card' }, h('h2', { text: 'Something went wrong' }), h('p', { class: 'muted', text: e.message })));
  }
}

const q = (path) => `${path}${path.includes('?') ? '&' : '?'}as_of=${state.asOf}`;

// ------------------------------------------------------------------ Overview
function kpiTile(label, value, goal, attainment, foot, pillEl, over = false) {
  return h('div', { class: 'card kpi' },
    h('div', { class: 'kpi-label', text: label }),
    h('div', { class: 'kpi-value num' }, value, goal !== null && goal !== undefined ? h('small', { text: `/ ${goal}` }) : null),
    attainment !== null && attainment !== undefined ? h('div', { class: `meter${over ? ' over' : ''}`, role: 'img', 'aria-label': `${Math.round(attainment * 100)}% of goal` }, h('span', { style: `width:${Math.min(100, attainment * 100)}%` })) : null,
    h('div', { class: 'kpi-foot' }, h('span', { text: foot }), pillEl));
}

async function pageOverview(view) {
  const [snap, ts, rec, bn, tasks, weekly] = await Promise.all([
    api.get(q('/api/snapshot')), api.get(q('/api/timeseries')), api.get(q('/api/recommendations')), api.get(q('/api/bottlenecks')), api.get(q('/api/tasks')), api.get(q('/api/weekly?metric=registrations')),
  ]);
  const t = snap.totals; const vt = snap.vs_target; const p = snap.pacing; const ph = snap.phase;
  const preEvent = ph.name === 'campaign' || ph.name === 'pre-launch';
  setTitle('Command center', `${snap.event.name} · snapshot at end of ${fmt.date(snap.as_of)} (IST)`);
  const phaseText = { 'pre-launch': 'Pre-launch', campaign: `Campaign live · ${ph.days_to_event} days to event`, event: 'Event in progress', 'post-event': 'Post-event review' }[ph.name];
  const top = h('div', { class: 'callout' + (preEvent ? '' : '') },
    h('strong', { text: phaseText }), ' · ',
    snap.target ? `Target plan in effect: ${snap.target.target_version} (since ${fmt.date(snap.target.effective_at)})` : 'No target plan in effect yet',
    preEvent ? ' · Visitor projections are assumption-based (see Pacing).' : '');

  const regStatus = preEvent ? statusPill(p.projection.registrations_status) : attainmentPill(vt?.registrations.attainment);
  const visStatus = preEvent ? statusPill(p.projection.visitors_status) : attainmentPill(vt?.visitors.attainment);
  const kpis = h('div', { class: 'grid g4' },
    kpiTile('Identified external people', fmt.int(t.identified_external), vt ? fmt.int(vt.identified_external.goal) : null, vt?.identified_external.attainment, preEvent ? `Projected ${fmt.int(p.projection.identified_external)}` : `${fmt.pct(vt?.identified_external.attainment, 0)} of goal`, preEvent ? statusPill(p.projection.identified_status) : attainmentPill(vt?.identified_external.attainment)),
    kpiTile('Registrations (external people)', fmt.int(t.registrations), vt ? fmt.int(vt.registrations.goal) : null, vt?.registrations.attainment, preEvent ? `Projected ${fmt.int(p.projection.registrations)}` : `${fmt.pct(vt?.registrations.attainment, 0)} of goal`, regStatus),
    kpiTile('Verified visitors', fmt.int(t.visitors), vt ? fmt.int(vt.visitors.goal) : null, vt?.visitors.attainment, preEvent ? `Projected ${fmt.int(p.projection.visitors)} (assumption)` : `${fmt.int(t.registered_visitors)} registered + ${fmt.int(t.walk_in_visitors)} walk-in`, visStatus),
    kpiTile('Net spend vs budget', fmt.inr(t.spend), vt ? fmt.inr(vt.budget.goal) : null, vt?.budget.attainment, `${fmt.inr(t.costs.cost_per_registration)} / registration`, statusPill(p.projection.budget_status), (vt?.budget.attainment || 0) > 1));

  // Cumulative chart with target + projection
  const chartCard = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'Registrations vs target' }), h('div', { class: 'subtle', text: 'Cumulative external registrations; confirmed = registrations whose latest status is confirmed on that day' }))));
  const chartBox = h('div');
  chartCard.append(chartBox);
  const labels = [...ts.dates];
  const cum = [...ts.cumulative.registrations];
  const conf = [...ts.series.confirmed_total];
  const series = [{ name: 'Registrations (cumulative)', values: cum, color: 'var(--s1)' }, { name: 'Currently confirmed', values: conf, color: 'var(--s3)' }];
  if (preEvent && snap.event.start_date > snap.as_of) {
    const proj = labels.map((_, i) => (i === labels.length - 1 ? cum[i] : null));
    let d = snap.as_of; let k = 0;
    while (d < snap.event.start_date) { d = shift(d, 1); k++; labels.push(d); cum.push(null); conf.push(null); proj.push(Math.round(t.registrations + p.run_rate.registrations_per_day * k)); }
    series.push({ name: `Run-rate projection (${p.window_days}-day avg)`, values: proj, color: 'var(--s1)', dash: true });
  }
  const refLines = snap.target ? [{ value: snap.target.registration_goal, label: `Goal ${fmt.int(snap.target.registration_goal)}` }] : [];

  const pace = h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', { text: 'Pacing' }), h('span', { class: 'subtle', text: `${p.window_days}-day run-rate` })),
    h('table', { class: 'tbl' }, h('tbody', {},
      h('tr', {}, h('td', { text: 'Registrations / day (current)' }), h('td', { class: 'r', text: fmt.int(p.run_rate.registrations_per_day) })),
      h('tr', {}, h('td', { text: 'Registrations / day (needed for goal)' }), h('td', { class: 'r', text: p.required_rate.registrations_per_day === null ? '—' : fmt.int(p.required_rate.registrations_per_day) })),
      h('tr', {}, h('td', { text: 'Spend / day (current)' }), h('td', { class: 'r', text: fmt.inr(p.run_rate.spend_per_day) })),
      h('tr', {}, h('td', { text: 'Projected registrations' }), h('td', { class: 'r', text: fmt.int(p.projection.registrations) })),
      h('tr', {}, h('td', { text: 'Projected verified visitors' }), h('td', { class: 'r', text: fmt.int(p.projection.visitors) })),
      h('tr', {}, h('td', { text: 'Projected spend' }), h('td', { class: 'r', text: fmt.inr(p.projection.spend) })))),
    h('p', { class: 'subtle', text: p.projection.method }),
    h('div', { class: 'row' }, h('span', { class: 'subtle', text: 'Status mix:' }), ...['confirmed', 'waitlisted', 'interested', 'cancelled'].map((s) => h('span', { class: 'pill neutral', text: `${s} ${fmt.int(t.status[s])}` }))));

  // Signals
  const sig = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Signals' }), h('a', { href: '#/decisions', text: 'All decisions →' })));
  const important = rec.campaigns.filter((c) => ['STOP', 'FIX', 'SCALE'].includes(c.decision)).slice(0, 5);
  for (const c of important) {
    sig.append(h('div', { class: 'signal' }, decisionPill(c.decision), h('div', {}, h('a', { href: `#/campaigns/${c.campaign_id}`, text: c.campaign_name }), h('p', { text: (c.reasons.find((r) => r.verdict === 'severe') || c.reasons.find((r) => r.verdict === 'warn') || c.reasons.find((r) => r.verdict === 'good'))?.text || '' }))));
  }
  if (bn.biggest_stage_leak) sig.append(h('div', { class: 'signal' }, h('span', { class: 'pill bad', text: '▼ Leak' }), h('div', {}, h('strong', { text: `${bn.biggest_stage_leak.from} → ${bn.biggest_stage_leak.to}` }), h('p', { text: `${fmt.int(bn.biggest_stage_leak.lost)} people lost at this step (${fmt.pct(bn.biggest_stage_leak.conversion)} conversion).` }))));

  // Weekly by campaign
  const wk = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'Weekly registrations by campaign' }), h('div', { class: 'subtle', text: 'Recorded acquisition source · Monday-start weeks' }))));
  const wkBox = h('div');
  wk.append(wkBox);

  // Tasks needing attention
  const open = tasks.filter((x) => x.status !== 'done');
  const soon = open.filter((x) => x.overdue || (x.due_date && x.due_date <= shift(state.asOf, 7))).slice(0, 6);
  const tk = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Tasks needing attention' }), h('a', { href: '#/tasks', text: `${open.length} open →` })));
  if (!soon.length) tk.append(h('div', { class: 'empty', text: 'Nothing overdue or due in the next 7 days.' }));
  for (const x of soon) tk.append(h('div', { class: 'signal' }, x.overdue ? h('span', { class: 'pill bad', text: '! Overdue' }) : h('span', { class: 'pill warn', text: `Due ${fmt.short(x.due_date)}` }), h('div', {}, h('strong', { text: x.title }), h('p', { text: `${x.owner_name || '—'} · ${taskStatusLabel[x.status]}${x.campaign_name ? ` · ${x.campaign_name}` : ''}` }))));

  view.replaceChildren(top, kpis, h('div', { class: 'grid g-main' }, chartCard, pace), h('div', { class: 'grid g-main' }, wk, sig), tk);
  lineChart(chartBox, { labels, series, refLines, height: 260, xFmt: fmt.short, tipTitle: (d) => fmt.date(d), tipFmt: fmt.int, ariaLabel: 'Cumulative registrations versus goal' });
  stackedColumns(wkBox, { labels: weekly.weeks, series: weekly.series.map((s) => ({ name: s.campaign_name, values: s.values, color: campaignColor(s.campaign_id) })), height: 250, tipTitle: (d) => `Week of ${fmt.date(d)}`, tipFmt: fmt.int, xFmt: (d) => fmt.short(d), ariaLabel: 'Weekly registrations by campaign' });
}

// ------------------------------------------------------------------ Funnel
async function pageFunnel(view) {
  const sel = state.route[1] || '';
  const [snap, bn] = await Promise.all([api.get(q('/api/snapshot')), api.get(q('/api/bottlenecks'))]);
  setTitle('Funnel & bottlenecks', `Snapshot at end of ${fmt.date(snap.as_of)} · ${sel ? campaignName(sel) : 'all campaigns'}`);
  const picker = h('select', { class: 'input', style: 'max-width:260px', 'aria-label': 'Campaign', onchange: (e) => { location.hash = `#/funnel${e.target.value ? `/${e.target.value}` : ''}`; } },
    h('option', { value: '', text: 'All campaigns' }), state.meta.campaigns.map((c) => h('option', { value: c.campaign_id, text: c.campaign_name, selected: c.campaign_id === sel })));
  let anon; let ident; let walk = null;
  if (!sel) { anon = snap.funnel.anonymous; ident = snap.funnel.identified; walk = snap.funnel.walk_in_visitors; } else {
    const c = snap.campaigns.find((x) => x.campaign_id === sel);
    const ev = snap.phase.name === 'event' || snap.phase.name === 'post-event';
    const st = (label, value, prev) => ({ label, value, conversion_from_previous: prev ? value / prev : null });
    anon = [st('Impressions (events)', c.impressions), st('Clicks (events)', c.clicks, c.impressions), st('Landing-page sessions', c.landing_page_sessions, c.clicks), st('Form starts (anonymous events)', c.form_starts_anon, c.landing_page_sessions)];
    ident = [st('Identified campaign leads', c.leads), st('Started registration', c.started_registration, c.leads), st('Registered (external people)', c.registrations, c.started_registration), ev ? st('Confirmed at event start', c.confirmed_at_event_start, c.registrations) : st('Currently confirmed', c.confirmed, c.registrations), st('Attended (verified, registered)', c.registered_visitors, ev ? c.confirmed_at_event_start : c.confirmed)];
  }
  const blendIdent = snap.funnel.identified;
  const funnelCard = (title, sub, steps, light, compareTo) => {
    const card = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: title }), h('div', { class: 'subtle', text: sub }))));
    const box = h('div');
    card.append(box);
    hBars(box, { items: steps.map((s, i) => ({ label: s.label, value: s.value, display: i === 0 ? fmt.int(s.value) : fmt.pct(s.conversion_from_previous), flag: compareTo && i > 0 && compareTo[i].conversion_from_previous !== null && s.conversion_from_previous !== null && s.conversion_from_previous < compareTo[i].conversion_from_previous - 0.05 })), fmt: fmt.int });
    box.querySelectorAll('.funnel-bar').forEach((b, i) => { b.append(h('b', { text: fmt.int(steps[i].value) })); if (light) b.classList.add('light'); });
    return card;
  };
  const identCard = funnelCard('Identified funnel (distinct people)', 'Right column = conversion from the previous step' + (sel ? ' · red = >5pp below the all-campaign rate' : ''), ident, false, sel ? blendIdent : null);
  if (walk !== null) identCard.append(h('p', { class: 'subtle', text: `+ ${fmt.int(walk)} walk-in visitors with no registration (outside this funnel) → ${fmt.int(snap.funnel.total_visitors)} total verified visitors.` }));
  const anonCard = funnelCard('Anonymous funnel (event counts)', 'Not unique people · not joinable to the identified funnel', anon, true);

  const leakTbl = h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', { text: 'Step' }), h('th', { class: 'r', text: 'Entered' }), h('th', { class: 'r', text: 'Lost' }), h('th', { class: 'r', text: 'Conversion' }))),
    h('tbody', {}, bn.stage_leaks.map((s) => h('tr', {}, h('td', { text: `${s.from} → ${s.to}` }), h('td', { class: 'r', text: fmt.int(s.entered) }), h('td', { class: 'r', text: fmt.int(s.lost) }), h('td', { class: 'r', text: fmt.pct(s.conversion) })))));
  const gaps = h('div', {}, bn.campaign_step_gaps.slice(0, 8).map((g) => h('div', { class: 'signal' }, h('span', { class: 'pill warn', text: `+${fmt.int(g.opportunity)}` }), h('div', {}, h('strong', { text: `${g.campaign_name} · ${g.step}` }), h('p', { text: `${fmt.pct(g.rate)} vs ${fmt.pct(g.blended)} blended on ${fmt.int(g.base)} people` })))));
  const ops = h('table', { class: 'tbl' }, h('tbody', {}, bn.operational_leaks.map((o) => h('tr', {}, h('td', {}, h('strong', { text: o.issue }), h('div', { class: 'subtle', text: o.detail })), h('td', { class: 'r', text: fmt.int(o.count) }), h('td', { class: 'r' }, h('button', { class: 'btn small', text: 'Ask why', onclick: () => askAnalyst(`As of ${state.asOf}, we have ${o.count} cases of "${o.issue}". Break this down by campaign, explain what's driving it, and recommend the top action.`) }))))));
  view.replaceChildren(
    h('div', { class: 'row' }, picker, h('span', { class: 'subtle', text: 'Identified = known people (person-level). Anonymous = platform event counts.' })),
    h('div', { class: 'grid g2' }, identCard, anonCard),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Where people drop' }), h('span', { class: 'subtle', text: `Biggest: ${bn.biggest_stage_leak?.from} → ${bn.biggest_stage_leak?.to}` })), leakTbl, h('h3', { style: 'margin-top:14px', text: 'Largest campaign gaps (sized vs the blended rate)' }), gaps, h('p', { class: 'subtle', text: bn.caveat })),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Operational leaks' }), h('span', { class: 'subtle', text: 'People you can still act on' })), ops)));
}

// ------------------------------------------------------------------ Campaigns
const SCORE_COLS = [
  ['campaign_name', 'Campaign', (c) => c.campaign_name],
  ['decision', 'Signal', null],
  ['spend', 'Spend', (c) => c.spend, 'inr'],
  ['budget_utilization', 'Budget used', (c) => c.budget_utilization, 'pct'],
  ['leads', 'Leads', (c) => c.leads, 'int'],
  ['registrations', 'Regs', (c) => c.registrations, 'int'],
  ['l2r', 'Lead→reg (matured)', (c) => c.rates.lead_to_registration_matured ?? c.rates.lead_to_registration, 'pct'],
  ['eng', 'Programme views', (c) => c.rates.engagement_rate, 'pct'],
  ['att', 'Attendance', (c) => c.rates.attendance_rate, 'pct'],
  ['opt', 'Opt-out', (c) => c.rates.opt_out_rate, 'pct'],
  ['cpr', '₹ / reg', (c) => c.costs.cost_per_registration, 'inr'],
  ['cpv', '₹ / visitor', (c) => c.costs.cost_per_visitor, 'inr'],
];

async function pageCampaigns(view) {
  const [snap, rec] = await Promise.all([api.get(q('/api/snapshot')), api.get(q('/api/recommendations'))]);
  setTitle('Campaigns', `Scorecard at end of ${fmt.date(snap.as_of)} · click a row for detail`);
  const decisions = Object.fromEntries(rec.campaigns.map((c) => [c.campaign_id, c.decision]));
  const ev = snap.phase.name === 'event' || snap.phase.name === 'post-event';
  let sortKey = state.cache.campSort || 'spend'; let dir = state.cache.campDir || -1;
  const wrap = h('div', { class: 'table-wrap' });
  const draw = () => {
    const col = SCORE_COLS.find((c) => c[0] === sortKey);
    const rows = [...snap.campaigns].sort((a, b) => {
      const va = sortKey === 'decision' ? decisions[a.campaign_id] : col[2](a); const vb = sortKey === 'decision' ? decisions[b.campaign_id] : col[2](b);
      return (va === vb ? 0 : va === null ? 1 : vb === null ? -1 : va < vb ? -1 : 1) * dir;
    });
    const t = snap.totals;
    const tbl = h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, SCORE_COLS.filter(([k]) => ev || k !== 'att').map(([k, label, , unit]) => h('th', { class: `sortable ${unit ? 'r' : ''}`, text: label + (sortKey === k ? (dir > 0 ? ' ↑' : ' ↓') : ''), onclick: () => { if (sortKey === k) dir = -dir; else { sortKey = k; dir = -1; } state.cache.campSort = sortKey; state.cache.campDir = dir; draw(); } })))),
      h('tbody', {}, rows.map((c) => h('tr', { class: 'clickable', onclick: () => { location.hash = `#/campaigns/${c.campaign_id}`; } },
        SCORE_COLS.filter(([k]) => ev || k !== 'att').map(([k, , get, unit]) => {
          if (k === 'campaign_name') return h('td', { class: 'name' }, h('span', { class: 'swatch', style: `background:${campaignColor(c.campaign_id)};margin-right:8px` }), h('strong', { text: c.campaign_name }), h('div', { class: 'subtle', text: `${c.owner_name || '—'} · ${c.status || '—'}` }));
          if (k === 'decision') return h('td', {}, decisionPill(decisions[c.campaign_id]));
          if (k === 'budget_utilization') return h('td', { class: 'r' }, h('span', { class: 'cell-mini-meter' }, h('span', { style: `width:${Math.min(100, (c.budget_utilization || 0) * 100)}%` })), fmt.pct(c.budget_utilization, 0));
          const v = get(c);
          return h('td', { class: 'r', text: unit === 'inr' ? fmt.inr(v) : unit === 'pct' ? fmt.pct(v) : fmt.int(v) });
        })))),
      h('tfoot', {}, h('tr', {}, h('td', { text: 'All campaigns' }), h('td', {}), h('td', { class: 'r', text: fmt.inr(t.spend) }), h('td', { class: 'r', text: '' }), h('td', { class: 'r', text: fmt.int(t.leads) }), h('td', { class: 'r', text: fmt.int(t.registrations) }), h('td', { class: 'r', text: fmt.pct(t.rates.lead_to_registration_matured) }), h('td', { class: 'r', text: fmt.pct(t.rates.engagement_rate) }), ev ? h('td', { class: 'r', text: fmt.pct(t.rates.attendance_rate) }) : null, h('td', { class: 'r', text: fmt.pct(t.rates.opt_out_rate) }), h('td', { class: 'r', text: fmt.inr(t.costs.cost_per_registration) }), h('td', { class: 'r', text: fmt.inr(t.costs.cost_per_visitor) }))));
    wrap.replaceChildren(tbl);
  };
  draw();
  const costBox = h('div');
  const metricKey = ev ? 'cost_per_visitor' : 'cost_per_registration';
  view.replaceChildren(
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'Campaign scorecard' }), h('div', { class: 'subtle', text: 'Lead→reg uses leads at least 14 days old so young campaigns are not penalised. Signals come from the decision rules (Decisions page).' })), h('button', { class: 'btn', text: '+ New campaign', onclick: () => campaignForm() })), wrap),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: ev ? 'Cost per verified visitor' : 'Cost per registration' }), h('span', { class: 'subtle', text: 'vs all-campaign blend' })), costBox),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Ask about campaigns' })), h('div', { class: 'chips' }, [
        'Which campaign should get the next ₹20,000 and why?',
        'Compare Paid Social and College Partnerships across the whole funnel.',
        'Which campaigns improved or worsened in the last 7 days?',
        'Is Creator Partners worth keeping? What would change your mind?',
      ].map((t) => h('button', { class: 'chip', text: t, onclick: () => askAnalyst(t) }))))));
  hBars(costBox, { items: snap.campaigns.map((c) => ({ label: c.campaign_name, value: c.costs[metricKey] || 0, color: campaignColor(c.campaign_id), display: fmt.inr(c.costs[metricKey]) })), ref: { value: snap.totals.costs[metricKey] || 0, label: `blended ${fmt.inr(snap.totals.costs[metricKey])}` }, fmt: fmt.inr });
}

function campaignForm(c = null) {
  const f = {};
  const field = (name, label, el, full = false) => { f[name] = el; return h('div', { class: `field${full ? ' full' : ''}` }, h('label', { text: label }), el); };
  const body = h('div', { class: 'form-grid' },
    field('campaign_name', 'Name', h('input', { class: 'input', value: c?.campaign_name || '' })),
    field('channel', 'Channel', h('input', { class: 'input', value: c?.channel || '' })),
    field('owner_id', 'Owner', h('select', { class: 'input' }, state.meta.team.map((t) => h('option', { value: t.owner_id, text: t.owner_name, selected: t.owner_id === c?.owner_id })))),
    field('status', 'Status', h('select', { class: 'input' }, ['planned', 'active', 'paused', 'stopped', 'completed'].map((s) => h('option', { value: s, text: s, selected: s === (c?.status || 'planned') })))),
    field('budget_allocation_inr', 'Budget allocation (₹)', h('input', { class: 'input', type: 'number', min: '0', step: '1000', value: c?.budget_allocation_inr ?? '' })),
    field('planned_start_at', 'Planned start', h('input', { class: 'input', type: 'date', value: c?.planned_start_at?.slice(0, 10) || '' })),
    field('target_audience', 'Target audience', h('input', { class: 'input', value: c?.target_audience || '' }), true),
    field('objective', 'Objective', h('input', { class: 'input', value: c?.objective || '' }), true),
    field('notes', 'Notes', h('textarea', { class: 'input', text: c?.notes || '' }), true));
  modal(c ? `Edit ${c.campaign_name}` : 'New campaign', body, [{ label: 'Save', primary: true, onClick: async () => {
    const payload = {};
    for (const [k, el] of Object.entries(f)) { const v = el.value.trim(); if (v !== '' || c) payload[k] = v === '' ? null : v; }
    if (payload.planned_start_at) payload.planned_start_at = `${payload.planned_start_at}T09:00:00+05:30`;
    if (!payload.campaign_name) throw new Error('Name is required');
    if (c) await api.patch(`/api/campaigns/${c.campaign_id}`, payload); else await api.post('/api/campaigns', payload);
    await refreshMeta(); toast('Campaign saved'); route();
  } }]);
}

async function pageCampaign(id) {
  const view = document.getElementById('view');
  const [snap, ts, rec, tasks, daily] = await Promise.all([api.get(q('/api/snapshot')), api.get(q(`/api/timeseries?campaign_id=${id}`)), api.get(q('/api/recommendations')), api.get(q(`/api/tasks?campaign_id=${id}`)), api.get(`/api/tables/campaign_daily?filter_field=campaign_id&filter_value=${encodeURIComponent(id)}&sort=activity_date&dir=desc&limit=40`)]);
  const c = snap.campaigns.find((x) => x.campaign_id === id);
  const meta = state.meta.campaigns.find((x) => x.campaign_id === id);
  if (!c || !meta) { view.replaceChildren(h('div', { class: 'card', text: `Campaign ${id} not found.` })); return; }
  const r = rec.campaigns.find((x) => x.campaign_id === id);
  setTitle(c.campaign_name, `${meta.channel} · ${c.owner_name} · snapshot at end of ${fmt.date(snap.as_of)}`);
  const ev = snap.phase.name === 'event' || snap.phase.name === 'post-event';
  const B = snap.totals;
  const tile = (label, v, sub) => h('div', { class: 'card kpi' }, h('div', { class: 'kpi-label', text: label }), h('div', { class: 'kpi-value num', text: v }), h('div', { class: 'kpi-foot' }, h('span', { text: sub })));
  const regBox = h('div'); const spendBox = h('div');
  const rcard = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Recommendation' }), decisionPill(r?.decision)),
    h('ul', { class: 'reasons' }, (r?.reasons || []).map((x) => h('li', { text: x.text }))),
    h('h3', { style: 'margin-top:10px', text: 'Suggested actions' }),
    h('div', { style: 'display:grid;gap:6px;margin-top:6px' }, (r?.suggested_actions || []).map((a) => h('div', { class: 'row' }, h('span', { style: 'flex:1', text: a }), h('button', { class: 'btn small', text: '+ Task', onclick: () => taskForm({ title: a.split(';')[0].slice(0, 120), campaign_id: id, owner_id: meta.owner_id, evidence: (r.reasons.find((x) => x.verdict !== 'ok') || r.reasons[0])?.text, priority: r.decision === 'STOP' ? 'P1' : 'P2' }) })))),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn', text: 'Ask the analyst to diagnose', onclick: () => askAnalyst(`Diagnose ${c.campaign_name} (${id}) as of ${state.asOf}: where does its funnel leak versus the blend, what changed recently, and what should we do next?`) })));
  const dailyTbl = h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Date', 'Impr.', 'Clicks', 'Sessions', 'Form starts', 'Spend', ''].map((x, i) => h('th', { class: i ? 'r' : '', text: x })))),
    h('tbody', {}, daily.rows.map((d) => h('tr', {}, h('td', { class: 'nowrap', text: fmt.short(d.activity_date) }), h('td', { class: 'r', text: fmt.int(d.impressions) }), h('td', { class: 'r', text: fmt.int(d.clicks) }), h('td', { class: 'r', text: fmt.int(d.landing_page_sessions) }), h('td', { class: 'r', text: fmt.int(d.registration_starts) }), h('td', { class: 'r', text: fmt.inr(d.marketing_spend_inr) }), h('td', { class: 'r' }, h('button', { class: 'btn small', text: 'Edit', onclick: () => rowForm('campaign_daily', d) }))))));
  view.replaceChildren(
    h('div', { class: 'row' }, h('a', { href: '#/campaigns', text: '← All campaigns' }), h('span', { class: 'spacer' }), h('span', { class: 'pill neutral', text: `Status: ${meta.status || '—'}` }), h('button', { class: 'btn', text: 'Edit campaign', onclick: () => campaignForm(meta) }), h('button', { class: 'btn', text: '+ Daily entry', onclick: () => rowForm('campaign_daily', null, { campaign_id: id, activity_date: state.asOf, platform: 'manual entry' }) })),
    h('div', { class: 'grid g4' },
      tile('Spend vs allocation', fmt.inr(c.spend), meta.budget_allocation_inr ? `${fmt.pct(c.budget_utilization, 0)} of ${fmt.inr(meta.budget_allocation_inr)}` : 'No allocation set'),
      tile('Registrations', fmt.int(c.registrations), `${fmt.pct(c.share_of_registrations)} of all · from ${fmt.int(c.leads)} leads`),
      tile(ev ? 'Verified visitors' : 'Currently confirmed', ev ? fmt.int(c.visitors) : fmt.int(c.confirmed), ev ? `Attendance ${fmt.pct(c.rates.attendance_rate)} (blend ${fmt.pct(B.rates.attendance_rate)})` : `Confirmation ${fmt.pct(c.rates.confirmation_rate)}`),
      tile(ev ? 'Cost per visitor' : 'Cost per registration', fmt.inr(ev ? c.costs.cost_per_visitor : c.costs.cost_per_registration), `Blend ${fmt.inr(ev ? B.costs.cost_per_visitor : B.costs.cost_per_registration)}`)),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Daily registrations' }), h('span', { class: 'subtle', text: 'by registered_at date' })), regBox),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Daily net spend' }), h('span', { class: 'subtle', text: 'negative = vendor credit' })), spendBox)),
    h('div', { class: 'grid g2' }, rcard,
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Rates vs blend' })),
        h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', { text: 'Metric' }), h('th', { class: 'r', text: 'This campaign' }), h('th', { class: 'r', text: 'All campaigns' }))),
          h('tbody', {}, [['CTR', 'ctr'], ['Lead → started', 'lead_to_start'], ['Started → registered', 'start_to_registration'], ['Lead → registration (matured)', 'lead_to_registration_matured'], ['Programme downloads / lead', 'engagement_rate'], ['Confirmation rate', 'confirmation_rate'], ['Cancellation rate', 'cancellation_rate'], ...(ev ? [['Attendance rate', 'attendance_rate'], ['Show-up (confirmed)', 'show_up_rate']] : []), ['Opt-out rate', 'opt_out_rate'], ['Email click rate', 'email_click_rate']].map(([l, k]) => h('tr', {}, h('td', { text: l }), h('td', { class: 'r', text: fmt.pct(c.rates[k]) }), h('td', { class: 'r', text: fmt.pct(B.rates[k]) }))))))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Daily marketing entries' }), h('span', { class: 'subtle', text: 'Latest 40 · editing updates every chart' })), h('div', { class: 'table-wrap', style: 'max-height:360px;overflow:auto' }, dailyTbl)),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Tasks for this campaign' }), h('button', { class: 'btn small', text: '+ Task', onclick: () => taskForm({ campaign_id: id, owner_id: meta.owner_id }) })),
        tasks.length ? tasks.map((x) => taskCard(x)) : h('div', { class: 'empty', text: 'No tasks yet.' }))));
  lineChart(regBox, { labels: ts.dates, series: [{ name: 'Registrations', values: ts.series.registrations, color: campaignColor(id) }], height: 200, xFmt: fmt.short, tipTitle: fmt.date, tipFmt: fmt.int });
  lineChart(spendBox, { labels: ts.dates, series: [{ name: 'Spend', values: ts.series.spend, color: campaignColor(id) }], height: 200, xFmt: fmt.short, tipTitle: fmt.date, yFmt: compact, tipFmt: fmt.inr });
}

// ------------------------------------------------------------------ Decisions
async function pageDecisions(view) {
  const win = Number(state.cache.window || 7);
  const [rec, cmp, inits] = await Promise.all([api.get(q('/api/recommendations')), api.get(q(`/api/compare?window=${win}`)), api.get(q('/api/initiatives'))]);
  setTitle('Decisions', `Scale · fix · stop — rules evaluated at end of ${fmt.date(rec.as_of)}`);
  const recCards = h('div', { class: 'grid g2' }, rec.campaigns.map((c) => h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('div', { class: 'row' }, h('span', { class: 'swatch', style: `background:${campaignColor(c.campaign_id)}` }), h('a', { href: `#/campaigns/${c.campaign_id}` }, h('h2', { text: c.campaign_name }))), decisionPill(c.decision)),
    h('div', { class: 'subtle', text: `${fmt.inr(c.key_numbers.spend)} spent · ${fmt.int(c.key_numbers.registrations)} regs · ${fmt.inr(c.key_numbers.cost_per_registration)}/reg${c.key_numbers.attendance_rate !== null && c.key_numbers.visitors ? ` · ${fmt.pct(c.key_numbers.attendance_rate)} attended` : ''}` }),
    h('ul', { class: 'reasons' }, c.reasons.map((r) => h('li', { text: r.text }))),
    h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'btn small', text: '+ Task from first action', onclick: () => taskForm({ title: c.suggested_actions[0]?.slice(0, 120), campaign_id: c.campaign_id, owner_id: state.meta.campaigns.find((x) => x.campaign_id === c.campaign_id)?.owner_id, evidence: (c.reasons.find((x) => x.verdict !== 'ok') || c.reasons[0])?.text, priority: c.decision === 'STOP' ? 'P1' : 'P2' }) }), h('button', { class: 'btn small ghost', text: 'Ask why', onclick: () => askAnalyst(`Why is ${c.campaign_name} marked ${c.decision} as of ${state.asOf}? Show the evidence and what threshold would flip the decision.`) })))));

  const winSel = h('select', { class: 'input', style: 'width:auto', onchange: (e) => { state.cache.window = e.target.value; route(); } }, [7, 14, 28].map((w) => h('option', { value: w, text: `Last ${w} days`, selected: w === win })));
  const cmpTbl = h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, h('th', { text: 'Campaign' }), h('th', { class: 'r', text: 'Regs now' }), h('th', { class: 'r', text: 'Regs before' }), h('th', { class: 'r', text: 'Δ' }), h('th', { class: 'r', text: 'Share of Δ' }), h('th', { class: 'r', text: '₹/reg now' }), h('th', { class: 'r', text: '₹/reg before' }))),
    h('tbody', {}, cmp.by_campaign.map((r) => h('tr', {}, h('td', { text: r.campaign_name }), h('td', { class: 'r', text: fmt.int(r.current.registrations) }), h('td', { class: 'r', text: fmt.int(r.previous.registrations) }), h('td', { class: 'r', text: `${r.change.registrations >= 0 ? '+' : ''}${r.change.registrations}` }), h('td', { class: 'r', text: fmt.pct(r.share_of_registration_change, 0) }), h('td', { class: 'r', text: fmt.inr(r.cpr_current) }), h('td', { class: 'r', text: fmt.inr(r.cpr_previous) })))),
    h('tfoot', {}, h('tr', {}, h('td', { text: 'Total' }), h('td', { class: 'r', text: fmt.int(cmp.totals.current.registrations) }), h('td', { class: 'r', text: fmt.int(cmp.totals.previous.registrations) }), h('td', { class: 'r', text: `${cmp.totals.change.registrations >= 0 ? '+' : ''}${cmp.totals.change.registrations}` }), h('td', {}), h('td', {}), h('td', {}))));

  // Simulator
  const fromSel = h('select', { class: 'input' }, state.meta.campaigns.map((c) => h('option', { value: c.campaign_id, text: c.campaign_name, selected: c.campaign_id === 'C02' })));
  const toSel = h('select', { class: 'input' }, state.meta.campaigns.map((c) => h('option', { value: c.campaign_id, text: c.campaign_name, selected: c.campaign_id === 'C04' })));
  const amt = h('input', { class: 'input', type: 'number', value: '20000', min: '1000', step: '1000' });
  const simOut = h('div', { class: 'subtle', text: 'Model estimate — uses a diminishing-returns curve calibrated on each campaign\'s own spend and registrations.' });
  const runSim = async () => {
    try {
      const r = await api.post('/api/simulate', { as_of: state.asOf, from_campaign_id: fromSel.value, to_campaign_id: toSel.value, amount_inr: Number(amt.value) });
      simOut.replaceChildren(h('div', { class: 'row' }, h('strong', { text: r.move })), h('table', { class: 'tbl' }, h('tbody', {},
        h('tr', {}, h('td', { text: 'Registrations lost / gained / net' }), h('td', { class: 'r', text: `−${r.registrations.lost} / +${r.registrations.gained} / ${r.registrations.net >= 0 ? '+' : ''}${r.registrations.net}` })),
        h('tr', {}, h('td', { text: 'Visitors lost / gained / net' }), h('td', { class: 'r', text: `−${r.visitors.lost} / +${r.visitors.gained} / ${r.visitors.net >= 0 ? '+' : ''}${r.visitors.net}` })))), h('p', { class: 'subtle', text: r.method }));
    } catch (e) { simOut.replaceChildren(h('span', { class: 'pill bad', text: e.message })); }
  };
  const sim = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Budget what-if' }), h('span', { class: 'pill neutral', text: 'Model estimate' })),
    h('div', { class: 'form-grid' }, h('div', { class: 'field' }, h('label', { text: 'Move from' }), fromSel), h('div', { class: 'field' }, h('label', { text: 'Move to' }), toSel), h('div', { class: 'field' }, h('label', { text: 'Amount (₹)' }), amt), h('div', { class: 'field' }, h('label', { html: '&nbsp;' }), h('button', { class: 'btn primary', text: 'Estimate impact', onclick: runSim }))), simOut);

  // Initiatives
  const initTbl = h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['#', 'Bet', 'Leading KPI', 'Now', 'Scale at', 'Stop at', 'Signal', 'Status', ''].map((x, i) => h('th', { class: i >= 3 && i <= 5 ? 'r' : '', text: x })))),
    h('tbody', {}, inits.map((it) => h('tr', {}, h('td', { text: it.rank ?? '' }), h('td', {}, h('strong', { text: it.name }), h('div', { class: 'subtle', text: it.hypothesis })), h('td', { text: `${it.kpi_label}${it.campaign_ids ? ` (${it.campaign_ids})` : ''}` }), h('td', { class: 'r', text: fmt.metric(it.kpi_value, it.kpi_unit) }), h('td', { class: 'r', text: fmt.metric(it.scale_threshold, it.kpi_unit) }), h('td', { class: 'r', text: fmt.metric(it.stop_threshold, it.kpi_unit) }), h('td', {}, decisionPill(it.signal)), h('td', { text: it.status }), h('td', {}, h('button', { class: 'btn small', text: 'Edit', onclick: () => rowForm('initiatives', it) }))))));

  // Settings
  const s = state.meta.settings; const inputs = {};
  const settingRow = (k, label, help) => { inputs[k] = h('input', { class: 'input', type: 'number', step: 'any', value: s[k] }); return h('div', { class: 'field' }, h('label', { text: label }), inputs[k], h('span', { class: 'subtle', text: help })); };
  const settings = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Decision thresholds & assumptions' }), h('button', { class: 'btn primary small', text: 'Save', onclick: async () => { try { const patch = Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, Number(el.value)])); await api.patch('/api/settings', patch); await refreshMeta(); toast('Settings saved — analytics recomputed'); route(); } catch (e) { toast(e.message, true); } } })),
    h('div', { class: 'form-grid' },
      settingRow('scale_cpr_ratio', 'Scale if ₹/reg ≤ × blend', 'e.g. 0.8'), settingRow('stop_cpr_ratio', 'Stop signal if ₹/reg ≥ × blend', 'e.g. 1.6'),
      settingRow('fix_conversion_gap_pp', 'Fix if lead→reg below blend by (pp)', ''), settingRow('stop_conversion_gap_pp', 'Severe if below blend by (pp)', ''),
      settingRow('fix_opt_out_rate', 'Watch opt-out rate ≥', 'share of leads'), settingRow('stop_opt_out_rate', 'Severe opt-out rate ≥', ''),
      settingRow('low_engagement_rate', 'Low programme-view rate <', 'early attendance-quality signal'), settingRow('maturity_days', 'Lead maturity (days)', 'conversion uses leads at least this old'),
      settingRow('min_leads_for_decision', 'Min leads before judging', ''), settingRow('run_rate_window_days', 'Run-rate window (days)', ''),
      settingRow('expected_show_up_rate', 'ASSUMPTION: show-up rate', 'pre-event visitor projection'), settingRow('expected_walk_ins', 'ASSUMPTION: walk-ins', 'pre-event projection'),
      settingRow('spend_elasticity', 'ASSUMPTION: spend elasticity', 'what-if response curve')));

  view.replaceChildren(
    h('div', { class: 'callout', text: rec.note }), recCards,
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'What is driving change' }), h('div', { class: 'subtle', text: `${cmp.current_period} vs ${cmp.previous_period}` })), winSel), h('div', { class: 'table-wrap' }, cmpTbl)),
    sim,
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('div', {}, h('h2', { text: 'Strategic bets (initiatives)' }), h('div', { class: 'subtle', text: 'Each bet has a leading KPI with scale / stop thresholds, evaluated live at the as-of date.' })), h('button', { class: 'btn small', text: '+ Initiative', onclick: () => rowForm('initiatives', null) })), h('div', { class: 'table-wrap' }, initTbl)),
    settings);
}

// ------------------------------------------------------------------ Tasks
function taskCard(t) {
  return h('div', { class: 'tcard', tabindex: '0', draggable: 'true', ondragstart: (e) => e.dataTransfer.setData('text/plain', t.task_id), onclick: () => taskForm(t), onkeydown: (e) => { if (e.key === 'Enter') taskForm(t); } },
    h('div', { class: 't-title', text: t.title }),
    h('div', { class: 't-meta' }, h('span', { class: `pill ${t.priority === 'P1' ? 'bad' : t.priority === 'P2' ? 'warn' : 'neutral'}`, text: t.priority || 'P2' }), t.overdue ? h('span', { class: 'pill bad', text: '! Overdue' }) : null, t.source === 'copilot' ? h('span', { class: 'pill accent', text: '✦ AI' }) : t.source === 'rule' ? h('span', { class: 'pill neutral', text: 'Rule' }) : null, h('span', { text: `${t.owner_name || ownerName(t.owner_id)} · due ${fmt.short(t.due_date)}` })),
    t.campaign_id ? h('div', { class: 't-meta' }, h('span', { class: 'swatch', style: `background:${campaignColor(t.campaign_id)}` }), h('span', { text: t.campaign_name || campaignName(t.campaign_id) })) : null,
    t.evidence ? h('div', { class: 't-ev', text: t.evidence }) : null);
}

export function taskForm(t = {}) {
  const isNew = !t.task_id;
  const f = {};
  const field = (name, label, el, full = false) => { f[name] = el; return h('div', { class: `field${full ? ' full' : ''}` }, h('label', { text: label }), el); };
  const body = h('div', { class: 'form-grid' },
    field('title', 'Title', h('input', { class: 'input', value: t.title || '' }), true),
    field('owner_id', 'Owner', h('select', { class: 'input' }, state.meta.team.map((x) => h('option', { value: x.owner_id, text: x.owner_name, selected: x.owner_id === t.owner_id })))),
    field('due_date', 'Due date', h('input', { class: 'input', type: 'date', value: t.due_date || shift(state.asOf, 3) })),
    field('status', 'Status', h('select', { class: 'input' }, Object.entries(taskStatusLabel).map(([v, l]) => h('option', { value: v, text: l, selected: v === (t.status || 'todo') })))),
    field('priority', 'Priority', h('select', { class: 'input' }, ['P1', 'P2', 'P3'].map((p) => h('option', { value: p, text: p, selected: p === (t.priority || 'P2') })))),
    field('campaign_id', 'Campaign', h('select', { class: 'input' }, h('option', { value: '', text: '— none —' }), state.meta.campaigns.map((c) => h('option', { value: c.campaign_id, text: c.campaign_name, selected: c.campaign_id === t.campaign_id })))),
    field('description', 'Description', h('textarea', { class: 'input', text: t.description || '' }), true),
    field('evidence', 'Evidence (the data point behind it)', h('textarea', { class: 'input', text: t.evidence || '' }), true));
  const actions = [{ label: isNew ? 'Create task' : 'Save', primary: true, onClick: async () => {
    const payload = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim() === '' ? null : el.value.trim()]));
    if (!payload.title) throw new Error('Title is required');
    if (isNew) await api.post('/api/tasks', payload); else await api.patch(`/api/tasks/${t.task_id}`, payload);
    toast(isNew ? 'Task created' : 'Task saved'); route();
  } }];
  if (!isNew) actions.unshift({ label: 'Delete', danger: true, onClick: async () => { if (!confirm('Delete this task?')) return false; await api.del(`/api/tasks/${t.task_id}`); toast('Task deleted'); route(); return true; } });
  modal(isNew ? 'New task' : `Task ${t.task_id}`, body, actions);
}

async function pageTasks(view) {
  const owner = state.cache.taskOwner || ''; const camp = state.cache.taskCamp || '';
  const tasks = await api.get(q(`/api/tasks?${owner ? `owner_id=${owner}&` : ''}${camp ? `campaign_id=${camp}` : ''}`));
  setTitle('Tasks', `Execution board · overdue is relative to ${fmt.date(state.asOf)}`);
  const ownerSel = h('select', { class: 'input', style: 'width:auto', onchange: (e) => { state.cache.taskOwner = e.target.value; route(); } }, h('option', { value: '', text: 'All owners' }), state.meta.team.map((t) => h('option', { value: t.owner_id, text: t.owner_name, selected: t.owner_id === owner })));
  const campSel = h('select', { class: 'input', style: 'width:auto', onchange: (e) => { state.cache.taskCamp = e.target.value; route(); } }, h('option', { value: '', text: 'All campaigns' }), state.meta.campaigns.map((c) => h('option', { value: c.campaign_id, text: c.campaign_name, selected: c.campaign_id === camp })));
  const cols = Object.entries(taskStatusLabel).map(([st, label]) => {
    const items = tasks.filter((t) => t.status === st);
    const col = h('div', { class: 'col', dataset: { status: st } }, h('div', { class: 'col-head' }, h('span', { text: label }), h('span', { class: 'pill neutral', text: items.length })), items.map(taskCard));
    col.addEventListener('dragover', (e) => e.preventDefault());
    col.addEventListener('drop', async (e) => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); if (id) { await api.patch(`/api/tasks/${id}`, { status: st }); route(); } });
    return col;
  });
  view.replaceChildren(h('div', { class: 'row' }, ownerSel, campSel, h('span', { class: 'spacer' }), h('span', { class: 'subtle', text: 'Drag cards between columns or click to edit.' }), h('button', { class: 'btn primary', text: '+ New task', onclick: () => taskForm({}) })), h('div', { class: 'board' }, cols));
}

// ------------------------------------------------------------------ Data
export function rowForm(table, row, defaults = {}) {
  const def = state.meta.tables[table];
  const isNew = !row;
  const f = {};
  const inputFor = (fd, v) => {
    if (fd.type === 'enum') return h('select', { class: 'input' }, h('option', { value: '', text: '—' }), fd.values.map((x) => h('option', { value: x, text: x, selected: x === v })));
    if (fd.type === 'boolean') return h('select', { class: 'input' }, ['true', 'false'].map((x) => h('option', { value: x, text: x, selected: String(v) === x })));
    if (fd.type === 'date') return h('input', { class: 'input', type: 'date', value: v || '' });
    if (fd.type === 'number') return h('input', { class: 'input', type: 'number', step: 'any', value: v ?? '' });
    if (fd.name === 'description' || fd.name === 'hypothesis' || fd.name === 'notes') return h('textarea', { class: 'input', text: v || '' });
    return h('input', { class: 'input', value: v ?? '', placeholder: fd.type === 'datetime' ? 'YYYY-MM-DDTHH:MM+05:30' : '' });
  };
  const body = h('div', { class: 'form-grid' }, def.fields.map((fd) => {
    const v = row ? row[fd.name] : defaults[fd.name];
    const el = inputFor(fd, v);
    if (!isNew && fd.name === def.key) el.disabled = true;
    f[fd.name] = el;
    return h('div', { class: `field${fd.type === 'text' && (fd.name.includes('description') || fd.name === 'hypothesis' || fd.name === 'name') ? ' full' : ''}` }, h('label', { text: `${fd.name}${fd.app ? ' (app)' : ''}`, title: fd.meaning }), el);
  }));
  const actions = [{ label: isNew ? 'Add row' : 'Save', primary: true, onClick: async () => {
    const payload = {};
    for (const [k, el] of Object.entries(f)) { if (el.disabled) continue; const v = el.value.trim(); if (isNew && v === '') continue; payload[k] = v === '' ? null : v; }
    if (isNew) await api.post(`/api/tables/${table}`, payload); else await api.patch(`/api/tables/${table}/${encodeURIComponent(row[def.key])}`, payload);
    await refreshMeta(); toast('Saved — analytics recomputed'); route();
  } }];
  if (!isNew) actions.unshift({ label: 'Delete', danger: true, onClick: async () => { if (!confirm('Delete this row?')) return false; await api.del(`/api/tables/${table}/${encodeURIComponent(row[def.key])}`); await refreshMeta(); toast('Row deleted'); route(); return true; } });
  modal(`${isNew ? 'Add' : 'Edit'} ${def.label} row`, h('div', {}, h('p', { class: 'subtle', text: 'Changes are validated, saved to the database, logged in the audit trail, and every chart/AI answer recomputes from them.' }), body), actions);
}

async function pageData(view) {
  const table = state.route[1] || 'campaign_daily';
  const search = state.cache.dataQ || ''; const offset = Number(state.cache.dataOff || 0);
  const [rows, audit] = await Promise.all([api.get(`/api/tables/${table}?limit=50&offset=${offset}${search ? `&q=${encodeURIComponent(search)}` : ''}`), api.get('/api/audit?limit=25')]);
  setTitle('Data', 'Source dataset + app data · edit, import, export, reset');
  const def = state.meta.tables[table];
  const tabSel = h('select', { class: 'input', style: 'width:auto', onchange: (e) => { state.cache.dataOff = 0; location.hash = `#/data/${e.target.value}`; } }, Object.entries(state.meta.tables).map(([k, t]) => h('option', { value: k, text: `${t.label} (${t.rows.toLocaleString('en-IN')})${t.source === 'app' ? ' · app' : ''}`, selected: k === table })));
  const qIn = h('input', { class: 'input', style: 'max-width:240px', placeholder: 'Search rows…', value: search, onkeydown: (e) => { if (e.key === 'Enter') { state.cache.dataQ = e.target.value; state.cache.dataOff = 0; route(); } } });
  const fileIn = h('input', { type: 'file', accept: '.xlsx,.csv', class: 'hidden', onchange: async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const isX = file.name.toLowerCase().endsWith('.xlsx');
      const url = isX ? '/api/import?type=xlsx' : `/api/import?type=csv&filename=${encodeURIComponent(file.name)}${state.meta.tables[file.name.replace(/\.csv$/i, '')] ? '' : `&table=${table}`}`;
      const r = await api.req('POST', url, buf, true);
      await refreshMeta();
      toast(`Imported ${r.reports.map((x) => `${x.table}: ${x.output_rows} rows (${x.exact_duplicates} dupes removed)`).join(' · ')}`);
      route();
    } catch (err) { toast(err.message, true); }
  } });
  const cols = def.fields.map((f) => f.name);
  const tbl = h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, cols.map((c) => h('th', { text: c })), h('th', {}))),
    h('tbody', {}, rows.rows.map((r) => h('tr', {}, cols.map((c) => h('td', { class: typeof r[c] === 'number' ? 'r' : '', text: r[c] === null || r[c] === undefined ? '' : String(r[c]).slice(0, 80) })), h('td', {}, h('button', { class: 'btn small', text: 'Edit', onclick: () => rowForm(table, r) }))))));
  const pager = h('div', { class: 'row' }, h('span', { class: 'subtle', text: `${rows.total.toLocaleString('en-IN')} rows · showing ${rows.total ? offset + 1 : 0}–${Math.min(offset + 50, rows.total)}` }), h('span', { class: 'spacer' }),
    h('button', { class: 'btn small', text: '← Prev', disabled: offset === 0, onclick: () => { state.cache.dataOff = Math.max(0, offset - 50); route(); } }),
    h('button', { class: 'btn small', text: 'Next →', disabled: offset + 50 >= rows.total, onclick: () => { state.cache.dataOff = offset + 50; route(); } }));
  const rep = state.meta.import_report || [];
  const quality = h('table', { class: 'tbl' }, h('thead', {}, h('tr', {}, ['Table', 'Rows in file', 'Exact duplicates removed', 'Conflicts', 'Rows kept'].map((x, i) => h('th', { class: i ? 'r' : '', text: x })))),
    h('tbody', {}, rep.map((r) => h('tr', {}, h('td', { text: r.table }), h('td', { class: 'r', text: fmt.int(r.input_rows) }), h('td', { class: 'r', text: fmt.int(r.exact_duplicates) }), h('td', { class: 'r', text: fmt.int(r.conflicting_duplicates.length) }), h('td', { class: 'r', text: fmt.int(r.output_rows) })))));
  const auditList = h('table', { class: 'tbl' }, h('tbody', {}, audit.map((a) => h('tr', {}, h('td', { class: 'subtle', text: a.ts.slice(0, 16).replace('T', ' ') }), h('td', {}, h('span', { class: `pill ${a.actor === 'copilot' ? 'accent' : 'neutral'}`, text: a.actor })), h('td', { text: `${a.action} ${a.collection}${a.record_id ? ` ${a.record_id}` : ''}` }), h('td', { class: 'subtle', text: a.note || '' })))));
  view.replaceChildren(
    h('div', { class: 'card' },
      h('div', { class: 'row', style: 'margin-bottom:12px' }, tabSel, qIn, h('span', { class: 'spacer' }),
        h('button', { class: 'btn', text: '+ Add row', onclick: () => rowForm(table, null) }),
        h('a', { class: 'btn', href: `/api/export/${table}.csv`, text: 'Export CSV' }),
        h('button', { class: 'btn', text: 'Import .xlsx / .csv', title: 'Upload the attendee workbook (all sheets) or one CSV (named like lead_interactions.csv, or replaces the selected table)', onclick: () => fileIn.click() }), fileIn,
        h('button', { class: 'btn danger', text: 'Reset to original', onclick: async () => { if (!confirm('Reset ALL data to the original dataset? Tasks, edits and imports will be lost.')) return; await api.post('/api/reset'); await refreshMeta(); toast('Reset to the original dataset'); route(); } })),
      h('div', { class: 'subtle', style: 'margin-bottom:8px', text: `${def.source === 'app' ? 'App-managed table.' : 'Source table from the provided dataset.'} Key: ${def.key}. Hover a field label in the editor for its meaning.` }),
      h('div', { class: 'table-wrap', style: 'max-height:520px;overflow:auto' }, tbl), pager),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Data quality on import' }), h('span', { class: 'subtle', text: 'Exact repeats of a stable ID are import copies' })), quality),
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { text: 'Change log' }), h('span', { class: 'subtle', text: 'Every edit, import, AI-confirmed action' })), h('div', { class: 'table-wrap', style: 'max-height:360px;overflow:auto' }, auditList))));
}

// ------------------------------------------------------------------ boot
async function boot() {
  try { const t = localStorage.getItem('gc-theme'); if (t) document.documentElement.dataset.theme = t; } catch { /* ignore */ }
  try {
    state.meta = await api.get('/api/meta');
  } catch (e) {
    document.getElementById('app').replaceChildren(h('div', { class: 'card', style: 'margin:40px', text: `Could not reach the server: ${e.message}` }));
    return;
  }
  let saved = null;
  try { saved = localStorage.getItem('gc-asof'); } catch { /* ignore */ }
  const cov = state.meta.coverage;
  state.asOf = saved && saved >= cov.history_start && saved <= cov.history_end ? saved : state.meta.default_as_of;
  renderShell();
  window.addEventListener('hashchange', route);
  route();
}
boot();
