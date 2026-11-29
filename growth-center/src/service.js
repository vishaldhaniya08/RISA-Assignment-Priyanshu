// Service layer: one place that turns the store into analytics, cached per data version.
// The REST API and the AI analyst's tools both call this, so they can never disagree.

import { buildIndex, computeSnapshot, computeTimeseries, toWeekly, DEFAULT_SETTINGS } from './analytics.js';
import { recommendCampaigns, findBottlenecks, comparePeriods, simulateBudgetShift, evaluateInitiatives } from './decisions.js';
import { isDateString } from './time.js';

export class GrowthService {
  constructor(store) {
    this.store = store;
    this._idxVersion = -1;
    this._idx = null;
    this._cache = new Map();
  }

  index() {
    if (this._idxVersion !== this.store.version) {
      this._idx = buildIndex(this.store.snapshotData());
      this._idxVersion = this.store.version;
      this._cache.clear();
    }
    return this._idx;
  }

  settings() { return { ...DEFAULT_SETTINGS, ...this.store.settings() }; }

  updateSettings(patch, actor = 'user') {
    const cur = this.store.settings();
    const next = { ...cur };
    for (const [k, v] of Object.entries(patch)) {
      if (!(k in DEFAULT_SETTINGS)) { const e = new Error(`Unknown setting "${k}"`); e.status = 400; throw e; }
      const n = Number(v);
      if (!Number.isFinite(n)) { const e = new Error(`Setting "${k}" must be a number`); e.status = 400; throw e; }
      next[k] = n;
    }
    this.store.setMeta('settings', next);
    this.store.logAudit(actor, 'update', 'settings', 'settings', cur, next, null);
    this.store.bump();
    return next;
  }

  coverage() {
    const ev = this.index().event;
    return { history_start: ev.history_start, history_end: ev.history_end, event_start: ev.starts_at, event_end: ev.ends_at };
  }

  defaultAsOf() { return this.index().event.history_end; }

  asOf(input) {
    const d = input || this.defaultAsOf();
    if (!isDateString(d)) { const e = new Error(`as_of must be a date in YYYY-MM-DD format (got "${input}")`); e.status = 400; throw e; }
    return d;
  }

  cached(key, fn) {
    this.index();
    if (!this._cache.has(key)) this._cache.set(key, fn());
    return this._cache.get(key);
  }

  snapshot(asOf) {
    const d = this.asOf(asOf);
    return this.cached(`snap|${d}`, () => computeSnapshot(this.index(), d, this.settings()));
  }

  timeseries(asOf, campaignId = null) {
    const d = this.asOf(asOf);
    return this.cached(`ts|${d}|${campaignId || ''}`, () => {
      const ts = computeTimeseries(this.index(), d, { campaignId });
      return { ...ts, weekly: toWeekly(ts) };
    });
  }

  recommendations(asOf) { const d = this.asOf(asOf); return this.cached(`rec|${d}`, () => recommendCampaigns(this.snapshot(d), this.settings())); }
  bottlenecks(asOf) { const d = this.asOf(asOf); return this.cached(`bn|${d}`, () => findBottlenecks(this.snapshot(d))); }
  compare(asOf, windowDays = 7, campaignId = null) {
    const d = this.asOf(asOf);
    const w = Math.max(1, Math.min(60, Number(windowDays) || 7));
    return this.cached(`cmp|${d}|${w}|${campaignId || ''}`, () => comparePeriods(this.index(), d, w, campaignId));
  }
  simulate(asOf, args) { return simulateBudgetShift(this.snapshot(asOf), args, this.settings()); }
  initiatives(asOf) { return evaluateInitiatives(this.snapshot(asOf), this.store.all('initiatives').sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))); }

  tasks({ asOf = null, status = null, owner_id = null, campaign_id = null } = {}) {
    const today = asOf ? this.asOf(asOf) : this.defaultAsOf();
    return this.store.all('tasks')
      .filter((t) => (!status || t.status === status) && (!owner_id || t.owner_id === owner_id) && (!campaign_id || t.campaign_id === campaign_id))
      .map((t) => ({ ...t, overdue: t.status !== 'done' && t.due_date && t.due_date < today, owner_name: this.store.get('team', t.owner_id)?.owner_name ?? null, campaign_name: t.campaign_id ? this.store.get('campaigns', t.campaign_id)?.campaign_name ?? null : null }))
      .sort((a, b) => (a.status === 'done') - (b.status === 'done') || String(a.due_date).localeCompare(String(b.due_date)));
  }
}
