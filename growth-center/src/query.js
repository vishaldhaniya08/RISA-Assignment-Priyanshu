// Generic, safe query engine over the app's tables (used by the AI analyst for questions the
// purpose-built tools don't cover). Applies the as-of cutoff per table, adds useful derived fields
// (person_type, status_as_of, attended...), supports filters, group-by and aggregates.

import { endOfDayMs, msToDateIST, weekStart } from './time.js';
import { statusAt } from './analytics.js';

const TIME_FIELD = {
  people: 'first_seen_at',
  interactions: 'occurred_at',
  registrations: 'registered_at',
  registration_history: 'effective_at',
  checkins: 'occurred_at',
  campaign_daily: 'activity_date',
  targets: 'effective_at',
};

export const QUERYABLE = {
  people: 'Identified people. Derived: is_registered, registration_campaign_id, status_as_of, is_visitor, first_seen_date.',
  interactions: 'Identified engagement actions. Derived: person_type, occurred_date, occurred_week.',
  registrations: 'Registrations. Derived: person_type, status_as_of, status_at_event_start, attended, registered_date, registered_week, days_from_first_seen.',
  registration_history: 'Registration status versions. Derived: effective_date, person_type.',
  checkins: 'Admission events. Derived: person_type, verified_admission (admitted+verified), occurred_date, occurred_hour.',
  campaign_daily: 'Daily anonymous marketing metrics and net spend per campaign. Derived: activity_week.',
  campaigns: 'Campaign definitions incl. app fields status and budget_allocation_inr.',
  targets: 'Target plan versions (effective_at <= as-of).',
  tasks: 'Team tasks (not time-filtered).',
  initiatives: 'Strategic bets (not time-filtered).',
  team: 'Owners.',
};

function deriveRows(table, idx, store, cutoff) {
  const eventStart = idx.event.start_ms;
  const statusCut = Math.min(cutoff, eventStart);
  const visitors = new Set();
  if (table === 'people' || table === 'registrations') {
    for (const c of idx.checkins) if (c._t <= cutoff && c.result === 'admitted' && c.verification === 'verified') visitors.add(c.person_id);
  }
  switch (table) {
    case 'people': {
      const regByPerson = new Map();
      for (const r of idx.regs) if (r._t <= cutoff && !regByPerson.has(r.person_id)) regByPerson.set(r.person_id, r);
      return [...idx.people.values()].filter((p) => p._t <= cutoff).map((p) => {
        const reg = regByPerson.get(p.person_id);
        return { ...strip(p), first_seen_date: msToDateIST(p._t), is_registered: Boolean(reg), registration_campaign_id: reg?.campaign_id ?? null, status_as_of: reg ? statusAt(idx, reg.registration_id, cutoff) : null, is_visitor: visitors.has(p.person_id) };
      });
    }
    case 'interactions':
      return idx.interactions.filter((i) => i._t <= cutoff).map((i) => ({ ...strip(i), person_type: i._type, occurred_date: msToDateIST(i._t), occurred_week: weekStart(msToDateIST(i._t)) }));
    case 'registrations':
      return idx.regs.filter((r) => r._t <= cutoff).map((r) => {
        const p = idx.people.get(r.person_id);
        return { ...strip(r), person_type: r._type, status_as_of: statusAt(idx, r.registration_id, cutoff), status_at_event_start: cutoff >= eventStart ? statusAt(idx, r.registration_id, statusCut) : null, attended: visitors.has(r.person_id), registered_date: msToDateIST(r._t), registered_week: weekStart(msToDateIST(r._t)), days_from_first_seen: p ? Math.round(((r._t - p._t) / 86400000) * 10) / 10 : null };
      });
    case 'registration_history':
      return store.all('registration_history').filter((h) => Date.parse(h.effective_at) <= cutoff).map((h) => ({ ...h, effective_date: h.effective_at.slice(0, 10), person_type: idx.typeOf(h.person_id) }));
    case 'checkins':
      return idx.checkins.filter((c) => c._t <= cutoff).map((c) => ({ ...strip(c), person_type: c._type, verified_admission: c.result === 'admitted' && c.verification === 'verified', occurred_date: msToDateIST(c._t), occurred_hour: Number(new Date(c._t + 5.5 * 3600000).getUTCHours()) }));
    case 'campaign_daily': {
      const asOfDate = msToDateIST(cutoff);
      return idx.daily.filter((d) => d.activity_date <= asOfDate).map((d) => ({ ...d, activity_week: weekStart(d.activity_date) }));
    }
    case 'targets':
      return store.all('targets').filter((t) => Date.parse(t.effective_at) <= cutoff);
    case 'campaigns': case 'tasks': case 'initiatives': case 'team':
      return store.all(table);
    default:
      throw new Error(`Table "${table}" is not queryable. Use one of: ${Object.keys(QUERYABLE).join(', ')}`);
  }
}

function strip(o) {
  const r = {};
  for (const [k, v] of Object.entries(o)) if (!k.startsWith('_')) r[k] = v;
  return r;
}

function listOf(val) {
  if (Array.isArray(val)) return val.map(String);
  if (val === null || val === undefined) return [];
  return String(val).split(',').map((x) => x.trim()).filter(Boolean);
}

function matches(row, f) {
  const v = row[f.field];
  const val = f.value;
  const cmp = (a, b) => {
    // date-only filter value against a datetime field compares on the date part
    if (typeof a === 'string' && typeof b === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b) && /^\d{4}-\d{2}-\d{2}T/.test(a)) a = a.slice(0, 10);
    return a < b ? -1 : a > b ? 1 : 0;
  };
  switch (f.op) {
    case 'eq': return v === val || (v !== null && val !== null && String(v) === String(val));
    case 'neq': return !(v === val || (v !== null && val !== null && String(v) === String(val)));
    case 'in': return listOf(val).includes(String(v));
    case 'not_in': return !listOf(val).includes(String(v));
    case 'gt': return v !== null && cmp(v, val) > 0;
    case 'gte': return v !== null && cmp(v, val) >= 0;
    case 'lt': return v !== null && cmp(v, val) < 0;
    case 'lte': return v !== null && cmp(v, val) <= 0;
    case 'contains': return v !== null && String(v).toLowerCase().includes(String(val).toLowerCase());
    case 'is_null': return v === null || v === undefined || v === '';
    case 'not_null': return !(v === null || v === undefined || v === '');
    default: throw new Error(`Unknown operator "${f.op}"`);
  }
}

/**
 * spec: { table, as_of, filters?: [{field, op, value}], group_by?: [field], metrics?: [{agg, field?, as?}],
 *         sort?: {by, dir}, limit?, columns? }
 * Without metrics, returns matching rows (projected to `columns` if given).
 */
export function runQuery(idx, store, spec) {
  const { table, as_of: asOf } = spec;
  if (!asOf) throw new Error('as_of (YYYY-MM-DD) is required');
  const cutoff = endOfDayMs(asOf);
  let rows = deriveRows(table, idx, store, cutoff);
  const known = rows.length ? new Set(Object.keys(rows[0])) : null;
  for (const f of spec.filters || []) {
    if (known && !known.has(f.field)) throw new Error(`Unknown field "${f.field}" in ${table}. Fields: ${[...known].join(', ')}`);
    rows = rows.filter((r) => matches(r, f));
  }
  const limit = Math.min(Math.max(1, spec.limit || 50), 200);
  if (!spec.metrics || spec.metrics.length === 0) {
    if (spec.sort?.by) rows.sort((a, b) => sortCmp(a[spec.sort.by], b[spec.sort.by], spec.sort.dir));
    const cols = spec.columns && spec.columns.length ? spec.columns : null;
    return {
      table, as_of: asOf, total_matching_rows: rows.length, returned: Math.min(limit, rows.length),
      rows: rows.slice(0, limit).map((r) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : r)),
      time_filter: TIME_FIELD[table] ? `${TIME_FIELD[table]} <= end of ${asOf} IST` : 'none (not time-based)',
    };
  }
  const groupBy = spec.group_by || [];
  for (const g of groupBy) if (known && !known.has(g)) throw new Error(`Unknown group_by field "${g}" in ${table}`);
  const groups = new Map();
  for (const r of rows) {
    const key = JSON.stringify(groupBy.map((g) => r[g] ?? null));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  if (groups.size === 0 && groupBy.length === 0) groups.set('[]', []);
  const out = [];
  for (const [key, list] of groups) {
    const row = Object.fromEntries(groupBy.map((g, i) => [g, JSON.parse(key)[i]]));
    for (const m of spec.metrics) {
      const name = m.as || (m.field ? `${m.agg}_${m.field}` : m.agg);
      if (m.field && known && !known.has(m.field)) throw new Error(`Unknown metric field "${m.field}" in ${table}`);
      const vals = m.field ? list.map((r) => r[m.field]).filter((v) => v !== null && v !== undefined) : list;
      switch (m.agg) {
        case 'count': row[name] = m.field ? vals.length : list.length; break;
        case 'count_distinct': row[name] = new Set(vals.map(String)).size; break;
        case 'sum': row[name] = vals.reduce((s, v) => s + Number(v), 0); break;
        case 'avg': row[name] = vals.length ? Math.round((vals.reduce((s, v) => s + Number(v), 0) / vals.length) * 10000) / 10000 : null; break;
        case 'min': row[name] = vals.length ? vals.reduce((a, b) => (b < a ? b : a)) : null; break;
        case 'max': row[name] = vals.length ? vals.reduce((a, b) => (b > a ? b : a)) : null; break;
        case 'true_rate': row[name] = vals.length ? Math.round((vals.filter(Boolean).length / vals.length) * 10000) / 10000 : null; break;
        default: throw new Error(`Unknown aggregate "${m.agg}" (use count, count_distinct, sum, avg, min, max, true_rate)`);
      }
    }
    out.push(row);
  }
  if (spec.sort?.by) out.sort((a, b) => sortCmp(a[spec.sort.by], b[spec.sort.by], spec.sort.dir));
  return {
    table, as_of: asOf, rows_scanned: rows.length, groups: out.length, returned: Math.min(limit, out.length),
    results: out.slice(0, limit),
    time_filter: TIME_FIELD[table] ? `${TIME_FIELD[table]} <= end of ${asOf} IST` : 'none (not time-based)',
  };
}

function sortCmp(a, b, dir = 'desc') {
  const s = dir === 'asc' ? 1 : -1;
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  return (a < b ? -1 : 1) * s;
}

export function tableFields(idx, store, table, asOf) {
  const rows = deriveRows(table, idx, store, endOfDayMs(asOf));
  return rows.length ? Object.keys(rows[0]) : [];
}
