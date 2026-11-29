// CampusFest Growth Center — HTTP server (no framework).
//   node server.js           (PORT, DATA_DIR, APP_PASSWORD, ANTHROPIC_API_KEY / GEMINI_API_KEY)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './src/db.js';
import { GrowthService } from './src/service.js';
import { Copilot } from './src/copilot/agent.js';
import { SOURCE_TABLES, APP_TABLES, ALL_TABLES, tableSchema } from './src/schema.js';
import { importWorkbook, importCsv, tableForCsvName } from './src/importer.js';
import { toCsv } from './src/csv.js';
import { METRICS } from './src/decisions.js';
import { SERIES_METRICS, DEFAULT_SETTINGS } from './src/analytics.js';

const here = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(path.join(here, '.env'));

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || path.join(here, 'data');
const store = new Store({ dbPath: path.join(DATA_DIR, 'growth.db'), sourceXlsx: path.join(here, 'data', 'source', 'attendee_dataset.xlsx') });
const service = new GrowthService(store);
const copilot = new Copilot({ service, store });

// ------------------------------------------------------------------ helpers
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body) || typeof body === 'string';
  res.writeHead(status, { 'content-type': isBuf ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(isBuf ? body : JSON.stringify(body));
}

async function readBody(req, limit = 25 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'Request body too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readJson(req) {
  const buf = await readBody(req, 2 * 1024 * 1024);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON body'); }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

function serveStatic(req, res, pathname) {
  const pub = path.join(here, 'public');
  let file = path.normalize(path.join(pub, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(pub)) return send(res, 403, 'Forbidden');
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(pub, 'index.html');
  if (!fs.existsSync(file)) return send(res, 404, 'Not found');
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}

function checkAuth(req, res) {
  const pw = process.env.APP_PASSWORD;
  if (!pw) return true;
  const h = req.headers.authorization || '';
  const [, b64] = h.split(' ');
  const decoded = b64 ? Buffer.from(b64, 'base64').toString('utf8') : '';
  if (decoded.split(':').slice(1).join(':') === pw) return true;
  res.writeHead(401, { 'www-authenticate': 'Basic realm="CampusFest Growth Center"', 'content-type': 'text/plain' });
  res.end('Authentication required');
  return false;
}

function mergeCampaignAppFields(rows) {
  return rows.map((r) => {
    const existing = store.get('campaigns', r.campaign_id);
    return { status: existing?.status ?? 'active', budget_allocation_inr: existing?.budget_allocation_inr ?? null, notes: existing?.notes ?? null, ...r };
  });
}

function tableRows(name, url) {
  let rows = store.all(name);
  const q = (url.searchParams.get('q') || '').toLowerCase().trim();
  if (q) rows = rows.filter((r) => Object.values(r).some((v) => v !== null && String(v).toLowerCase().includes(q)));
  const ff = url.searchParams.get('filter_field');
  const fv = url.searchParams.get('filter_value');
  if (ff && fv !== null) rows = rows.filter((r) => String(r[ff] ?? '') === fv);
  const sort = url.searchParams.get('sort') || tableSchema(name).key;
  const dir = url.searchParams.get('dir') === 'desc' ? -1 : 1;
  rows = [...rows].sort((a, b) => {
    const x = a[sort]; const y = b[sort];
    if (x === y) return 0;
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    return (x < y ? -1 : 1) * dir;
  });
  const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') || 50)));
  return { table: name, total: rows.length, offset, limit, rows: rows.slice(offset, offset + limit) };
}

// ------------------------------------------------------------------ routes
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), handler });

route('GET', '/api/health', () => ({ ok: true, version: store.version }));

route('GET', '/api/meta', () => ({
  event: service.index().event,
  coverage: service.coverage(),
  default_as_of: service.defaultAsOf(),
  campaigns: store.all('campaigns').sort((a, b) => a.campaign_id.localeCompare(b.campaign_id)),
  team: store.all('team'),
  settings: service.settings(),
  default_settings: DEFAULT_SETTINGS,
  import_report: store.getMeta('import_report'),
  last_import: store.getMeta('last_import'),
  seeded_at: store.getMeta('seeded_at'),
  copilot: copilot.status(),
  tables: Object.fromEntries(Object.entries(ALL_TABLES).map(([n, d]) => [n, { label: d.label, key: d.key, source: n in SOURCE_TABLES ? 'dataset' : 'app', rows: store.all(n).length, fields: d.fields }])),
  metrics: Object.fromEntries(Object.entries(METRICS).map(([k, m]) => [k, { label: m.label, unit: m.unit, better: m.better }])),
  series_metrics: SERIES_METRICS,
  data_version: store.version,
}));

route('GET', '/api/snapshot', ({ url }) => service.snapshot(url.searchParams.get('as_of')));
route('GET', '/api/timeseries', ({ url }) => {
  const ts = service.timeseries(url.searchParams.get('as_of'), url.searchParams.get('campaign_id') || null);
  return { dates: ts.dates, series: ts.series, cumulative: ts.cumulative, weekly: ts.weekly, campaign_id: ts.campaign_id };
});
route('GET', '/api/weekly', ({ url }) => {
  const asOf = url.searchParams.get('as_of');
  const metric = url.searchParams.get('metric') || 'registrations';
  if (!(metric in SERIES_METRICS)) throw new HttpError(400, `Unknown metric ${metric}`);
  const campaigns = store.all('campaigns').sort((a, b) => a.campaign_id.localeCompare(b.campaign_id));
  const all = service.timeseries(asOf);
  const weeks = all.weekly.map((w) => w.week_start);
  return { metric, weeks, series: campaigns.map((c) => ({ campaign_id: c.campaign_id, campaign_name: c.campaign_name, values: service.timeseries(asOf, c.campaign_id).weekly.map((w) => w[metric]) })) };
});
route('GET', '/api/recommendations', ({ url }) => service.recommendations(url.searchParams.get('as_of')));
route('GET', '/api/bottlenecks', ({ url }) => service.bottlenecks(url.searchParams.get('as_of')));
route('GET', '/api/compare', ({ url }) => service.compare(url.searchParams.get('as_of'), url.searchParams.get('window') || 7, url.searchParams.get('campaign_id') || null));
route('POST', '/api/simulate', async ({ req }) => {
  const b = await readJson(req);
  return service.simulate(b.as_of, { from_campaign_id: b.from_campaign_id, to_campaign_id: b.to_campaign_id, amount_inr: Number(b.amount_inr) });
});

// Management: tasks, initiatives, campaigns, settings
route('GET', '/api/tasks', ({ url }) => service.tasks({ asOf: url.searchParams.get('as_of'), status: url.searchParams.get('status'), owner_id: url.searchParams.get('owner_id'), campaign_id: url.searchParams.get('campaign_id') }));
route('POST', '/api/tasks', async ({ req }) => store.insert('tasks', await readJson(req)));
route('PATCH', '/api/tasks/:id', async ({ req, params }) => store.update('tasks', params.id, await readJson(req)));
route('DELETE', '/api/tasks/:id', ({ params }) => store.remove('tasks', params.id));
route('GET', '/api/initiatives', ({ url }) => service.initiatives(url.searchParams.get('as_of')));
route('POST', '/api/initiatives', async ({ req }) => store.insert('initiatives', await readJson(req)));
route('PATCH', '/api/initiatives/:id', async ({ req, params }) => store.update('initiatives', params.id, await readJson(req)));
route('DELETE', '/api/initiatives/:id', ({ params }) => store.remove('initiatives', params.id));
route('POST', '/api/campaigns', async ({ req }) => {
  const b = await readJson(req);
  if (b.owner_id && !b.owner_name) b.owner_name = store.get('team', b.owner_id)?.owner_name;
  b.created_at ??= new Date().toISOString();
  b.status ??= 'planned';
  return store.insert('campaigns', b);
});
route('PATCH', '/api/campaigns/:id', async ({ req, params }) => {
  const b = await readJson(req);
  if (b.owner_id && !b.owner_name) b.owner_name = store.get('team', b.owner_id)?.owner_name;
  return store.update('campaigns', params.id, b);
});
route('PATCH', '/api/settings', async ({ req }) => service.updateSettings(await readJson(req)));

// Data: browse / edit / import / export / reset / audit
route('GET', '/api/tables/:name', ({ url, params }) => { tableSchema(params.name); return tableRows(params.name, url); });
route('POST', '/api/tables/:name', async ({ req, params }) => store.insert(params.name, await readJson(req)));
route('PATCH', '/api/tables/:name/:id', async ({ req, params }) => store.update(params.name, decodeURIComponent(params.id), await readJson(req)));
route('DELETE', '/api/tables/:name/:id', ({ params }) => store.remove(params.name, decodeURIComponent(params.id)));
route('GET', '/api/export/:file', ({ params, res }) => {
  const name = params.file.replace(/\.csv$/, '');
  const schema = tableSchema(name);
  const csv = toCsv(store.all(name), schema.fields.map((f) => f.name));
  res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${(schema.csv || `${name}.csv`)}"` });
  res.end(csv);
  return undefined;
});
route('POST', '/api/import', async ({ req, url }) => {
  const kind = url.searchParams.get('type') || 'csv';
  const body = await readBody(req);
  const reports = [];
  if (kind === 'xlsx') {
    const { tables, reports: rep } = importWorkbook(body);
    if (!Object.keys(tables).length) throw new HttpError(400, 'No recognised sheets found (expected the attendee dataset sheet names).');
    for (const r of rep) if (r.errors.length) throw new HttpError(400, `${r.table}: ${r.errors.slice(0, 5).join('; ')}`);
    for (const [name, rows] of Object.entries(tables)) store.replaceTable(name, name === 'campaigns' ? mergeCampaignAppFields(rows) : rows, { note: 'xlsx import' });
    reports.push(...rep);
  } else {
    const name = url.searchParams.get('table') || tableForCsvName(url.searchParams.get('filename'));
    if (!name || !(name in ALL_TABLES)) throw new HttpError(400, 'Specify ?table=<name> (or a recognised CSV file name such as lead_interactions.csv)');
    const { rows, report } = importCsv(name, body.toString('utf8'));
    if (report.errors.length) throw new HttpError(400, `${name}: ${report.errors.slice(0, 5).join('; ')}`);
    if (!rows.length) throw new HttpError(400, 'CSV contained no rows');
    store.replaceTable(name, name === 'campaigns' ? mergeCampaignAppFields(rows) : rows, { note: 'csv import' });
    reports.push(report);
  }
  store.setMeta('last_import', { at: new Date().toISOString(), kind, reports });
  return { ok: true, reports };
});
route('POST', '/api/reset', () => { store.resetToOriginal(); return { ok: true }; });
route('GET', '/api/audit', ({ url }) => store.audit({ limit: Math.min(500, Number(url.searchParams.get('limit') || 100)), collection: url.searchParams.get('collection') }));

// AI analyst
route('GET', '/api/chat/status', () => copilot.status());
route('GET', '/api/chat/sessions', () => store.listSessions());
route('POST', '/api/chat/sessions', () => store.createSession());
route('GET', '/api/chat/sessions/:id', ({ params }) => {
  const s = store.getSession(params.id);
  if (!s) throw new HttpError(404, 'Session not found');
  return { id: s.id, title: s.title, provider: s.provider, messages: store.messages(s.id), actions: store.pendingActions(s.id) };
});
route('DELETE', '/api/chat/sessions/:id', ({ params }) => { store.deleteSession(params.id); return { ok: true }; });
route('POST', '/api/chat/sessions/:id/messages', async ({ req, res, params }) => {
  const b = await readJson(req);
  if (!b.text || !String(b.text).trim()) throw new HttpError(400, 'text is required');
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  const emit = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  try {
    await copilot.chat({ sessionId: params.id === 'new' ? null : params.id, text: String(b.text).slice(0, 4000), asOf: b.as_of, onEvent: emit });
  } catch (e) {
    emit('error', { message: e.message });
  } finally {
    clearInterval(ping);
    res.end();
  }
  return undefined;
});
route('POST', '/api/chat/actions/:id/confirm', ({ params }) => copilot.decide(params.id, 'confirm'));
route('POST', '/api/chat/actions/:id/reject', ({ params }) => copilot.decide(params.id, 'reject'));

// ------------------------------------------------------------------ server
export const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (!checkAuth(req, res)) return;
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url.pathname);
  const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
  if (!r) return send(res, 404, { error: `No route ${req.method} ${url.pathname}` });
  try {
    const params = url.pathname.match(r.re).groups || {};
    const out = await r.handler({ req, res, url, params });
    if (out !== undefined && !res.headersSent) send(res, 200, out);
  } catch (e) {
    const status = e.status || (/must be|Unknown|required|invalid|cannot/i.test(e.message) ? 400 : 500);
    if (status >= 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: e.message });
    else res.end();
  }
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => {
    const s = copilot.status();
    console.log(`CampusFest Growth Center running on http://localhost:${PORT}`);
    console.log(`Data: ${path.join(DATA_DIR, 'growth.db')}  ·  AI analyst: ${s.configured ? `${s.provider} (${s.model})` : `not configured — ${s.reason}`}`);
    if (process.env.APP_PASSWORD) console.log('Password protection: ON (HTTP Basic auth)');
  });
}

export { store, service, copilot };
