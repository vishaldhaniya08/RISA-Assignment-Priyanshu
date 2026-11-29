// Persistence: SQLite (node:sqlite, built into Node 22) + in-memory cache.
// Every mutation is validated against the schema, written through to SQLite, recorded in the
// audit log (who/what/before/after), and bumps a version counter so analytics recompute.

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { ALL_TABLES, SOURCE_TABLES, tableSchema } from './schema.js';
import { coerceValue, importWorkbook } from './importer.js';
import { msToIsoIST } from './time.js';
import { seedAppData } from './seed.js';

const nowIso = () => msToIsoIST(Date.now());

export class Store {
  constructor({ dbPath, sourceXlsx }) {
    this.dbPath = dbPath;
    this.sourceXlsx = sourceXlsx;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS records (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (collection, id));
      CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, actor TEXT, action TEXT, collection TEXT, record_id TEXT, before TEXT, after TEXT, note TEXT);
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS chat_sessions (id TEXT PRIMARY KEY, title TEXT, created_at TEXT, updated_at TEXT, provider TEXT, native TEXT);
      CREATE TABLE IF NOT EXISTS chat_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, created_at TEXT);
      CREATE TABLE IF NOT EXISTS pending_actions (id TEXT PRIMARY KEY, session_id TEXT, status TEXT, action TEXT, result TEXT, created_at TEXT, decided_at TEXT);
    `);
    this.version = 0;
    this.mem = {};
    if (!this.getMeta('seeded_at')) this.seed();
    this.load();
  }

  // ---------------------------------------------------------------- meta
  getMeta(key) {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : null;
  }
  setMeta(key, value) {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  }

  // ---------------------------------------------------------------- seed / reset
  seed() {
    const { tables, reports } = importWorkbook(fs.readFileSync(this.sourceXlsx));
    const app = seedAppData(tables);
    const ins = this.db.prepare('INSERT OR REPLACE INTO records (collection, id, data) VALUES (?, ?, ?)');
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM records');
      for (const [name, rows] of Object.entries({ ...tables, ...app.tables })) {
        const key = tableSchema(name).key;
        for (const r of rows) ins.run(name, String(r[key]), JSON.stringify(r));
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this.setMeta('seeded_at', nowIso());
    this.setMeta('import_report', reports);
    this.setMeta('settings', app.settings);
    this.setMeta('source', { file: path.basename(this.sourceXlsx), note: 'Original attendee dataset (CampusFest 2025, fictional).' });
  }

  resetToOriginal(actor = 'user') {
    this.seed();
    this.db.exec('DELETE FROM pending_actions');
    this.load();
    this.logAudit(actor, 'reset', '*', null, null, null, 'Database reset to the original dataset and seed app data.');
    this.bump();
  }

  load() {
    this.mem = {};
    for (const name of Object.keys(ALL_TABLES)) this.mem[name] = new Map();
    for (const row of this.db.prepare('SELECT collection, id, data FROM records').all()) {
      if (!this.mem[row.collection]) this.mem[row.collection] = new Map();
      this.mem[row.collection].set(row.id, JSON.parse(row.data));
    }
    this.bump();
  }

  bump() { this.version++; }

  // ---------------------------------------------------------------- reads
  all(collection) {
    const m = this.mem[collection];
    if (!m) throw new Error(`Unknown table "${collection}"`);
    return [...m.values()];
  }
  get(collection, id) { return this.mem[collection]?.get(String(id)) ?? null; }
  snapshotData() {
    return Object.fromEntries(Object.keys(SOURCE_TABLES).map((n) => [n, this.all(n)]));
  }
  settings() { return this.getMeta('settings') || {}; }

  // ---------------------------------------------------------------- validation
  normalize(collection, input, { partial = false, existing = null } = {}) {
    const schema = tableSchema(collection);
    const out = partial && existing ? { ...existing } : {};
    const errors = [];
    for (const f of schema.fields) {
      if (!(f.name in input)) continue;
      try { out[f.name] = coerceValue(f, input[f.name]); } catch (e) { errors.push(e.message); }
    }
    const unknown = Object.keys(input).filter((k) => !schema.fields.some((f) => f.name === k));
    if (unknown.length) errors.push(`Unknown field(s) for ${collection}: ${unknown.join(', ')}`);
    if (errors.length) { const e = new Error(errors.join('; ')); e.status = 400; throw e; }
    return out;
  }

  fillDenormalized(collection, row) {
    // Keep readable labels in sync with IDs on user-entered rows.
    if (row.campaign_id && 'campaign_name' in Object.fromEntries(tableSchema(collection).fields.map((f) => [f.name, 1]))) {
      const c = this.get('campaigns', row.campaign_id);
      if (c && !row.campaign_name) row.campaign_name = c.campaign_name;
      if (c && collection === 'campaign_daily') { row.owner_id ??= c.owner_id; row.owner_name ??= c.owner_name; }
    }
    if (row.owner_id && 'owner_name' in Object.fromEntries(tableSchema(collection).fields.map((f) => [f.name, 1])) && !row.owner_name) {
      const t = this.get('team', row.owner_id);
      if (t) row.owner_name = t.owner_name;
    }
    return row;
  }

  nextId(collection) {
    const prefix = { tasks: 'TASK-', initiatives: 'BET-', campaigns: 'C', campaign_daily: 'MD-', team: 'T' }[collection] || `${collection.slice(0, 3).toUpperCase()}-`;
    let max = 0;
    for (const id of this.mem[collection].keys()) {
      const m = String(id).match(/(\d+)$/);
      if (m && String(id).startsWith(prefix)) max = Math.max(max, Number(m[1]));
    }
    const width = collection === 'campaigns' || collection === 'team' ? 2 : 4;
    return `${prefix}${String(max + 1).padStart(width, '0')}`;
  }

  // ---------------------------------------------------------------- writes
  insert(collection, input, { actor = 'user', note = null } = {}) {
    const schema = tableSchema(collection);
    const row = this.normalize(collection, input);
    if (!row[schema.key]) row[schema.key] = this.nextId(collection);
    const id = String(row[schema.key]);
    if (this.mem[collection].has(id)) { const e = new Error(`${collection} ${id} already exists`); e.status = 409; throw e; }
    if (collection === 'tasks') { row.created_at ??= nowIso(); row.updated_at = nowIso(); row.status ??= 'todo'; row.priority ??= 'P2'; row.source ??= 'manual'; }
    this.fillDenormalized(collection, row);
    this.write(collection, id, row);
    this.logAudit(actor, 'insert', collection, id, null, row, note);
    this.bump();
    return row;
  }

  update(collection, id, patch, { actor = 'user', note = null } = {}) {
    const schema = tableSchema(collection);
    const existing = this.get(collection, id);
    if (!existing) { const e = new Error(`${collection} ${id} not found`); e.status = 404; throw e; }
    if (patch[schema.key] && String(patch[schema.key]) !== String(id)) { const e = new Error('The record key cannot be changed'); e.status = 400; throw e; }
    const row = this.normalize(collection, patch, { partial: true, existing });
    if (collection === 'tasks') row.updated_at = nowIso();
    this.write(collection, id, row);
    this.logAudit(actor, 'update', collection, id, existing, row, note);
    this.bump();
    return row;
  }

  remove(collection, id, { actor = 'user', note = null } = {}) {
    const existing = this.get(collection, id);
    if (!existing) { const e = new Error(`${collection} ${id} not found`); e.status = 404; throw e; }
    this.db.prepare('DELETE FROM records WHERE collection = ? AND id = ?').run(collection, String(id));
    this.mem[collection].delete(String(id));
    this.logAudit(actor, 'delete', collection, id, existing, null, note);
    this.bump();
    return existing;
  }

  replaceTable(collection, rows, { actor = 'user', note = null } = {}) {
    const key = tableSchema(collection).key;
    const ins = this.db.prepare('INSERT INTO records (collection, id, data) VALUES (?, ?, ?)');
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM records WHERE collection = ?').run(collection);
      for (const r of rows) ins.run(collection, String(r[key]), JSON.stringify(r));
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    const before = this.mem[collection].size;
    this.mem[collection] = new Map(rows.map((r) => [String(r[key]), r]));
    this.logAudit(actor, 'replace_table', collection, null, { rows: before }, { rows: rows.length }, note);
    this.bump();
  }

  write(collection, id, row) {
    this.db.prepare('INSERT INTO records (collection, id, data) VALUES (?, ?, ?) ON CONFLICT(collection, id) DO UPDATE SET data = excluded.data').run(collection, String(id), JSON.stringify(row));
    this.mem[collection].set(String(id), row);
  }

  // ---------------------------------------------------------------- audit
  logAudit(actor, action, collection, recordId, before, after, note) {
    this.db.prepare('INSERT INTO audit (ts, actor, action, collection, record_id, before, after, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(nowIso(), actor, action, collection, recordId === null || recordId === undefined ? null : String(recordId), before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, note);
  }
  audit({ limit = 100, collection = null } = {}) {
    const rows = collection
      ? this.db.prepare('SELECT * FROM audit WHERE collection = ? ORDER BY id DESC LIMIT ?').all(collection, limit)
      : this.db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT ?').all(limit);
    return rows.map((r) => ({ ...r, before: r.before ? JSON.parse(r.before) : null, after: r.after ? JSON.parse(r.after) : null }));
  }

  // ---------------------------------------------------------------- chat persistence
  createSession(title = 'New conversation') {
    const id = `S${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.db.prepare('INSERT INTO chat_sessions (id, title, created_at, updated_at, provider, native) VALUES (?, ?, ?, ?, NULL, NULL)').run(id, title, nowIso(), nowIso());
    return this.getSession(id);
  }
  getSession(id) {
    const s = this.db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(id);
    if (!s) return null;
    return { ...s, native: s.native ? JSON.parse(s.native) : null };
  }
  listSessions() {
    return this.db.prepare('SELECT id, title, created_at, updated_at, provider FROM chat_sessions ORDER BY updated_at DESC').all();
  }
  saveSessionNative(id, provider, native, title = null) {
    this.db.prepare('UPDATE chat_sessions SET provider = ?, native = ?, updated_at = ?, title = COALESCE(?, title) WHERE id = ?').run(provider, JSON.stringify(native), nowIso(), title, id);
  }
  deleteSession(id) {
    this.db.prepare('DELETE FROM chat_messages WHERE session_id = ?').run(id);
    this.db.prepare('DELETE FROM pending_actions WHERE session_id = ?').run(id);
    this.db.prepare('DELETE FROM chat_sessions WHERE id = ?').run(id);
  }
  addMessage(sessionId, role, content) {
    const r = this.db.prepare('INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, ?, ?, ?)').run(sessionId, role, JSON.stringify(content), nowIso());
    return Number(r.lastInsertRowid);
  }
  messages(sessionId) {
    return this.db.prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id').all(sessionId).map((m) => ({ ...m, content: JSON.parse(m.content) }));
  }
  addPendingAction(sessionId, action) {
    const id = `A${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.db.prepare('INSERT INTO pending_actions (id, session_id, status, action, result, created_at, decided_at) VALUES (?, ?, ?, ?, NULL, ?, NULL)').run(id, sessionId, 'pending', JSON.stringify(action), nowIso());
    return id;
  }
  getPendingAction(id) {
    const r = this.db.prepare('SELECT * FROM pending_actions WHERE id = ?').get(id);
    return r ? { ...r, action: JSON.parse(r.action), result: r.result ? JSON.parse(r.result) : null } : null;
  }
  decidePendingAction(id, status, result) {
    this.db.prepare('UPDATE pending_actions SET status = ?, result = ?, decided_at = ? WHERE id = ?').run(status, JSON.stringify(result), nowIso(), id);
  }
  pendingActions(sessionId) {
    return this.db.prepare('SELECT * FROM pending_actions WHERE session_id = ? ORDER BY created_at').all(sessionId).map((r) => ({ ...r, action: JSON.parse(r.action), result: r.result ? JSON.parse(r.result) : null }));
  }
}
