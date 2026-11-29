// Tools for the AI Growth Analyst. Every tool calls the same GrowthService the dashboard uses,
// so the AI can never disagree with the UI. Outputs are compact JSON; errors are returned to the
// model as tool errors so it can correct itself.

import { SOURCE_TABLES, APP_TABLES, KNOWN_GAPS, tableSchema } from '../schema.js';
import { METRICS } from '../decisions.js';
import { SERIES_METRICS, DEFAULT_SETTINGS } from '../analytics.js';
import { runQuery, QUERYABLE, tableFields } from '../query.js';
import { evaluate } from '../calc.js';

const asOfProp = { type: 'string', description: 'Snapshot date YYYY-MM-DD (end of day IST). Defaults to the dashboard date given in the user message context.' };

export const TOOL_DEFS = [
  {
    name: 'get_overview',
    description: 'Headline KPIs at a date: targets in effect vs actuals (identified people, registrations, verified visitors, spend vs budget), registration status mix, funnel rates, costs, gate stats, campaign phase, run-rate pacing and projections (projections are assumption-based before the event).',
    input_schema: { type: 'object', properties: { as_of: asOfProp }, required: [] },
  },
  {
    name: 'get_campaign_metrics',
    description: 'Per-campaign scorecard at a date: spend, budget allocation, impressions/clicks/sessions (anonymous), leads, started, registrations, status mix, visitors, rates (ctr, lead_to_registration, lead_to_registration_matured, engagement_rate, confirmation, cancellation, attendance, show_up, opt_out, email rates), costs (per lead / registration / visitor), shares.',
    input_schema: { type: 'object', properties: { as_of: asOfProp, campaign_ids: { type: 'array', items: { type: 'string' }, description: 'Optional campaign ids (e.g. ["C02"]). Omit for all.' } }, required: [] },
  },
  {
    name: 'get_funnel',
    description: 'Funnel at a date. Anonymous funnel (impressions → clicks → sessions → form starts; event counts) and identified funnel (leads → started registration → registered → confirmed → attended) with step conversions. Optionally for one campaign.',
    input_schema: { type: 'object', properties: { as_of: asOfProp, campaign_id: { type: 'string' } }, required: [] },
  },
  {
    name: 'get_timeseries',
    description: `Daily or weekly series up to a date. Metrics: ${Object.keys(SERIES_METRICS).join(', ')}. Use for trends, peaks, week-over-week questions.`,
    input_schema: {
      type: 'object',
      properties: {
        as_of: asOfProp,
        metrics: { type: 'array', items: { type: 'string', enum: Object.keys(SERIES_METRICS) }, description: 'One or more series metrics.' },
        granularity: { type: 'string', enum: ['day', 'week'] },
        campaign_id: { type: 'string' },
        from_date: { type: 'string', description: 'Optional start date YYYY-MM-DD.' },
      },
      required: ['metrics'],
    },
  },
  {
    name: 'get_recommendations',
    description: 'Rule-based SCALE / MAINTAIN / FIX / STOP / INSUFFICIENT_DATA recommendation per campaign at a date, with the evidence (metric vs blended benchmark), thresholds used, and suggested actions.',
    input_schema: { type: 'object', properties: { as_of: asOfProp }, required: [] },
  },
  {
    name: 'get_bottlenecks',
    description: 'Where the funnel leaks at a date: stage-by-stage losses, campaign step gaps sized as "+N if it matched the blended rate", and operational leaks (abandoned starts, brochure-only, unconfirmed, waitlist, cancellations, no-shows, gate issues).',
    input_schema: { type: 'object', properties: { as_of: asOfProp }, required: [] },
  },
  {
    name: 'compare_periods',
    description: 'What is driving change: last N days vs the previous N days by campaign (leads, registrations, spend, clicks, cancellations, cost per registration), with each campaign\'s share of the total registration change.',
    input_schema: { type: 'object', properties: { as_of: asOfProp, window_days: { type: 'integer', minimum: 1, maximum: 60 }, campaign_id: { type: 'string' } }, required: [] },
  },
  {
    name: 'simulate_budget_shift',
    description: 'What-if MODEL ESTIMATE for moving budget between two campaigns (diminishing-returns response curve calibrated on each campaign\'s spend and registrations to date). Always present results as an estimate with its assumptions.',
    input_schema: { type: 'object', properties: { as_of: asOfProp, from_campaign_id: { type: 'string' }, to_campaign_id: { type: 'string' }, amount_inr: { type: 'number' } }, required: ['from_campaign_id', 'to_campaign_id', 'amount_inr'] },
  },
  {
    name: 'get_initiatives',
    description: 'The team\'s strategic bets (initiatives) with hypothesis, KPI, scale/stop thresholds, budget, owner, status and the live KPI value + signal (SCALE / ITERATE / STOP / NO_DATA) at a date.',
    input_schema: { type: 'object', properties: { as_of: asOfProp }, required: [] },
  },
  {
    name: 'list_tasks',
    description: 'Tasks in the management tool with owner, campaign, due date, status, priority, evidence and an overdue flag relative to the as-of date.',
    input_schema: { type: 'object', properties: { as_of: asOfProp, status: { type: 'string', enum: ['todo', 'in_progress', 'blocked', 'done'] }, owner_id: { type: 'string' }, campaign_id: { type: 'string' } }, required: [] },
  },
  {
    name: 'query_data',
    description: `Flexible read-only query for questions other tools don't cover. Tables: ${Object.entries(QUERYABLE).map(([k, v]) => `${k} (${v})`).join(' | ')}. Rows are filtered to the as-of date. Use metrics for aggregates (count, count_distinct, sum, avg, min, max, true_rate) with optional group_by; without metrics it returns rows. Check field names with get_data_dictionary if unsure.`,
    input_schema: {
      type: 'object',
      properties: {
        table: { type: 'string', enum: Object.keys(QUERYABLE) },
        as_of: asOfProp,
        filters: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, op: { type: 'string', enum: ['eq', 'neq', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'contains', 'is_null', 'not_null'] }, value: {} }, required: ['field', 'op'] } },
        group_by: { type: 'array', items: { type: 'string' } },
        metrics: { type: 'array', items: { type: 'object', properties: { agg: { type: 'string', enum: ['count', 'count_distinct', 'sum', 'avg', 'min', 'max', 'true_rate'] }, field: { type: 'string' }, as: { type: 'string' } }, required: ['agg'] } },
        sort: { type: 'object', properties: { by: { type: 'string' }, dir: { type: 'string', enum: ['asc', 'desc'] } } },
        columns: { type: 'array', items: { type: 'string' }, description: 'Columns to return when listing rows.' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      required: ['table'],
    },
  },
  {
    name: 'calculate',
    description: 'Exact arithmetic. Use for every derived number (ratios, differences, percentages, projections). Supports + - * / % ^ ( ) and round(x,d), min, max, abs, sqrt, sum, avg, pct(a,b). Write numbers without thousands separators.',
    input_schema: { type: 'object', properties: { expression: { type: 'string' }, label: { type: 'string', description: 'What this calculates.' } }, required: ['expression'] },
  },
  {
    name: 'get_data_dictionary',
    description: 'Tables and fields, metric definitions, decision thresholds/assumptions, campaign and team ids, data coverage, and KNOWN GAPS (what the data does not contain). Call this before saying something is or is not in the data.',
    input_schema: { type: 'object', properties: { topic: { type: 'string', enum: ['all', 'tables', 'metrics', 'gaps', 'ids', 'settings'] } }, required: [] },
  },
  {
    name: 'propose_actions',
    description: 'Propose changes for the user to CONFIRM in the UI (nothing changes until they click Confirm). Types: create_task {title, description?, owner_id, due_date (YYYY-MM-DD), priority (P1|P2|P3), campaign_id?, initiative_id?, evidence}; update_task {task_id, status?, owner_id?, due_date?, priority?}; update_campaign {campaign_id, status? (planned|active|paused|stopped|completed), budget_allocation_inr?, notes?}; update_initiative {initiative_id, status? (proposed|testing|scaling|paused|stopped), notes?}. Include the data evidence for each.',
    input_schema: {
      type: 'object',
      properties: {
        rationale: { type: 'string', description: 'One-line reason shown to the user.' },
        actions: {
          type: 'array',
          minItems: 1,
          maxItems: 6,
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['create_task', 'update_task', 'update_campaign', 'update_initiative'] },
              task_id: { type: 'string' }, campaign_id: { type: 'string' }, initiative_id: { type: 'string' },
              title: { type: 'string' }, description: { type: 'string' }, owner_id: { type: 'string' }, due_date: { type: 'string' },
              priority: { type: 'string', enum: ['P1', 'P2', 'P3'] }, status: { type: 'string' }, budget_allocation_inr: { type: 'number' },
              notes: { type: 'string' }, evidence: { type: 'string' },
            },
            required: ['type'],
          },
        },
      },
      required: ['actions'],
    },
  },
];

// ------------------------------------------------------------------ helpers
function compactOverview(snap) {
  const t = snap.totals;
  return {
    as_of: snap.as_of,
    cutoff: snap.cutoff_ist,
    phase: snap.phase,
    target_in_effect: snap.target,
    vs_target: snap.vs_target,
    identified_external: t.identified_external,
    identified_by_type: t.identified_by_type,
    leads_campaign_sourced: t.leads,
    walk_ins_identified: t.walk_ins_identified,
    started_registration: t.started_registration,
    registrations_external: t.registrations,
    internal_registrations_excluded: t.internal_registrations_excluded,
    registration_status: t.status,
    confirmed_at_event_start: t.confirmed_at_event_start,
    visitors: { total: t.visitors, registered: t.registered_visitors, walk_in: t.walk_in_visitors, by_day: t.visitors_by_day, registered_no_shows: t.registered_no_shows },
    gate: t.gate,
    spend_inr: t.spend,
    anonymous: { impressions: t.impressions, clicks: t.clicks, landing_page_sessions: t.landing_page_sessions, form_starts: t.form_starts_anon, reach_sum_not_unique: t.reach_sum },
    leaks: { abandoned_starts: t.abandoned_starts, brochure_without_registration: t.brochure_without_registration, email_clickers_without_registration: t.email_clickers_without_registration, opted_out: t.opted_out },
    rates: t.rates,
    costs_inr: t.costs,
    pacing: snap.pacing,
  };
}

function campaignRow(c) {
  const { planned_start, planned_end, first_activity, last_activity, active_days, ...rest } = c;
  return { ...rest, schedule: { planned_start, planned_end, first_activity, last_activity, active_days } };
}

function dictionary(service, topic = 'all') {
  const store = service.store;
  const idx = service.index();
  const out = {};
  const asOf = service.defaultAsOf();
  if (topic === 'all' || topic === 'tables') {
    out.tables = {};
    for (const [name, def] of Object.entries({ ...SOURCE_TABLES, ...APP_TABLES })) {
      out.tables[name] = { label: def.label, source: name in SOURCE_TABLES ? 'provided dataset' : 'app-managed', rows: store.all(name).length, fields: def.fields.map((f) => `${f.name} (${f.type}${f.values ? `: ${f.values.join('|')}` : ''}) — ${f.meaning}`) };
      if (QUERYABLE[name]) out.tables[name].query_fields_incl_derived = tableFields(idx, store, name, asOf);
    }
  }
  if (topic === 'all' || topic === 'metrics') {
    out.metric_definitions = {
      identified_external: 'Distinct people with person_type=external and first_seen_at <= cutoff (includes walk-ins once they are seen).',
      leads: 'Identified external people whose first touch is a campaign (attributed to first_campaign_id).',
      registrations: 'Distinct EXTERNAL people with a registration created <= cutoff. Internal registrations are excluded and reported separately.',
      status: 'Latest registration_history version effective <= cutoff (interested, confirmed, waitlisted, cancelled).',
      visitors: 'Distinct EXTERNAL people with at least one admitted AND verified check-in <= cutoff. Repeat admissions count once.',
      attendance_rate: 'Registered visitors ÷ registrations.',
      show_up_rate: 'Registered visitors ÷ registrations confirmed at event start.',
      lead_to_registration_matured: `Registrations among leads first seen at least ${service.settings().maturity_days} days before the cutoff ÷ those leads (avoids penalising leads too young to have registered).`,
      engagement_rate: 'Leads who downloaded the programme brochure ÷ leads (early quality signal).',
      spend: 'Net marketing_spend_inr (debits minus credits) with activity_date <= as-of date.',
      cost_per_visitor: 'Spend ÷ verified visitors attributed to the campaign (walk-ins are unattributed).',
      attribution: 'Single-source: registrations and check-ins carry the recorded acquisition campaign. Not causal lift.',
      kpi_catalog: Object.fromEntries(Object.entries(METRICS).map(([k, m]) => [k, `${m.label} (${m.unit}, ${m.better === 'up' ? 'higher is better' : m.better === 'down' ? 'lower is better' : 'neutral'})`])),
      series_metrics: SERIES_METRICS,
    };
  }
  if (topic === 'all' || topic === 'gaps') out.known_gaps = KNOWN_GAPS;
  if (topic === 'all' || topic === 'ids') {
    out.campaigns = store.all('campaigns').map((c) => ({ campaign_id: c.campaign_id, campaign_name: c.campaign_name, channel: c.channel, owner_id: c.owner_id, owner_name: c.owner_name, status: c.status, budget_allocation_inr: c.budget_allocation_inr }));
    out.team = store.all('team');
    out.initiatives = store.all('initiatives').map((i) => ({ initiative_id: i.initiative_id, name: i.name, rank: i.rank }));
  }
  if (topic === 'all' || topic === 'settings') out.settings_and_assumptions = { ...service.settings(), note: 'expected_show_up_rate, expected_walk_ins and spend_elasticity are ASSUMPTIONS used only for projections / what-ifs.' };
  out.coverage = { ...service.coverage(), default_as_of: asOf };
  return out;
}

function validateAction(service, a) {
  const store = service.store;
  const must = (cond, msg) => { if (!cond) throw new Error(msg); };
  const exists = (col, id) => id === undefined || id === null || id === '' || Boolean(store.get(col, id));
  switch (a.type) {
    case 'create_task': {
      must(a.title, 'create_task needs a title');
      must(a.owner_id && exists('team', a.owner_id), `create_task needs a valid owner_id (${store.all('team').map((t) => t.owner_id).join(', ')})`);
      must(exists('campaigns', a.campaign_id), `Unknown campaign_id ${a.campaign_id}`);
      must(exists('initiatives', a.initiative_id), `Unknown initiative_id ${a.initiative_id}`);
      const row = store.normalize('tasks', pickDefined(a, ['title', 'description', 'owner_id', 'due_date', 'priority', 'campaign_id', 'initiative_id', 'evidence']));
      return { type: a.type, payload: { ...row, source: 'copilot' } };
    }
    case 'update_task': {
      must(a.task_id && store.get('tasks', a.task_id), `Unknown task_id ${a.task_id}`);
      must(exists('team', a.owner_id), `Unknown owner_id ${a.owner_id}`);
      const patch = pickDefined(a, ['status', 'owner_id', 'due_date', 'priority']);
      must(Object.keys(patch).length, 'update_task needs at least one field to change');
      store.normalize('tasks', patch);
      return { type: a.type, id: a.task_id, payload: patch, before: pickDefined(store.get('tasks', a.task_id), Object.keys(patch)) };
    }
    case 'update_campaign': {
      must(a.campaign_id && store.get('campaigns', a.campaign_id), `Unknown campaign_id ${a.campaign_id}`);
      const patch = pickDefined(a, ['status', 'budget_allocation_inr', 'notes']);
      must(Object.keys(patch).length, 'update_campaign needs status, budget_allocation_inr or notes');
      store.normalize('campaigns', patch);
      return { type: a.type, id: a.campaign_id, payload: patch, before: pickDefined(store.get('campaigns', a.campaign_id), Object.keys(patch)) };
    }
    case 'update_initiative': {
      must(a.initiative_id && store.get('initiatives', a.initiative_id), `Unknown initiative_id ${a.initiative_id}`);
      const patch = pickDefined(a, ['status', 'notes']);
      must(Object.keys(patch).length, 'update_initiative needs status or notes');
      store.normalize('initiatives', patch);
      return { type: a.type, id: a.initiative_id, payload: patch, before: pickDefined(store.get('initiatives', a.initiative_id), Object.keys(patch)) };
    }
    default:
      throw new Error(`Unknown action type ${a.type}`);
  }
}

function pickDefined(o, keys) {
  const r = {};
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== '') r[k] = o[k];
  return r;
}

/** Apply a confirmed action. Returns a short result object. */
export function applyAction(service, action) {
  const store = service.store;
  const note = 'Proposed by AI analyst, confirmed by user';
  switch (action.type) {
    case 'create_task': { const row = store.insert('tasks', action.payload, { actor: 'copilot', note }); return { created: 'task', task_id: row.task_id, title: row.title }; }
    case 'update_task': { store.update('tasks', action.id, action.payload, { actor: 'copilot', note }); return { updated: 'task', task_id: action.id, changes: action.payload }; }
    case 'update_campaign': { store.update('campaigns', action.id, action.payload, { actor: 'copilot', note }); return { updated: 'campaign', campaign_id: action.id, changes: action.payload }; }
    case 'update_initiative': { store.update('initiatives', action.id, action.payload, { actor: 'copilot', note }); return { updated: 'initiative', initiative_id: action.id, changes: action.payload }; }
    default: throw new Error(`Unknown action type ${action.type}`);
  }
}

/**
 * Execute a tool. ctx = { service, defaultAsOf, sessionId, onAction(action) -> id }
 * Returns a JSON-serialisable result; throws on invalid input (reported to the model as an error).
 */
export async function executeTool(name, input, ctx) {
  const { service } = ctx;
  const args = input || {};
  const asOf = service.asOf(args.as_of || ctx.defaultAsOf);
  switch (name) {
    case 'get_overview':
      return compactOverview(service.snapshot(asOf));
    case 'get_campaign_metrics': {
      const snap = service.snapshot(asOf);
      let rows = snap.campaigns;
      if (args.campaign_ids?.length) {
        const unknown = args.campaign_ids.filter((id) => !rows.some((c) => c.campaign_id === id));
        if (unknown.length) throw new Error(`Unknown campaign id(s): ${unknown.join(', ')}. Known: ${rows.map((c) => `${c.campaign_id}=${c.campaign_name}`).join(', ')}`);
        rows = rows.filter((c) => args.campaign_ids.includes(c.campaign_id));
      }
      return { as_of: asOf, blended: { rates: snap.totals.rates, costs: snap.totals.costs, spend: snap.totals.spend, registrations: snap.totals.registrations, visitors: snap.totals.visitors }, campaigns: rows.map(campaignRow) };
    }
    case 'get_funnel': {
      const snap = service.snapshot(asOf);
      if (!args.campaign_id) return { as_of: asOf, ...snap.funnel };
      const c = snap.campaigns.find((x) => x.campaign_id === args.campaign_id);
      if (!c) throw new Error(`Unknown campaign_id ${args.campaign_id}`);
      const step = (label, value, prev) => ({ label, value, conversion_from_previous: prev ? Math.round((value / prev) * 10000) / 10000 : null });
      const eventStarted = snap.phase.name === 'event' || snap.phase.name === 'post-event';
      return {
        as_of: asOf, campaign_id: c.campaign_id, campaign_name: c.campaign_name,
        anonymous: [step('Impressions', c.impressions), step('Clicks', c.clicks, c.impressions), step('Landing-page sessions', c.landing_page_sessions, c.clicks), step('Form starts (anonymous)', c.form_starts_anon, c.landing_page_sessions)],
        identified: [step('Leads', c.leads), step('Started registration', c.started_registration, c.leads), step('Registered', c.registrations, c.started_registration), eventStarted ? step('Confirmed at event start', c.confirmed_at_event_start, c.registrations) : step('Currently confirmed', c.confirmed, c.registrations), step('Attended (verified)', c.registered_visitors, eventStarted ? c.confirmed_at_event_start : c.confirmed)],
        blended_rates: snap.totals.rates,
      };
    }
    case 'get_timeseries': {
      const metrics = args.metrics?.length ? args.metrics : ['registrations'];
      for (const m of metrics) if (!(m in SERIES_METRICS)) throw new Error(`Unknown series metric ${m}`);
      if (args.campaign_id && !service.store.get('campaigns', args.campaign_id)) throw new Error(`Unknown campaign_id ${args.campaign_id}`);
      const ts = service.timeseries(asOf, args.campaign_id || null);
      const from = args.from_date || null;
      if ((args.granularity || 'week') === 'week') {
        return { as_of: asOf, campaign_id: args.campaign_id || null, granularity: 'week (Monday start; partial weeks have days < 7)', rows: ts.weekly.filter((w) => !from || w.week_start >= from).map((w) => ({ week_start: w.week_start, days: w.days, ...Object.fromEntries(metrics.map((m) => [m, w[m]])) })), definitions: Object.fromEntries(metrics.map((m) => [m, SERIES_METRICS[m]])) };
      }
      const rows = ts.dates.map((d, i) => ({ date: d, ...Object.fromEntries(metrics.map((m) => [m, ts.series[m][i]])) })).filter((r) => !from || r.date >= from);
      return { as_of: asOf, campaign_id: args.campaign_id || null, granularity: 'day', rows: rows.slice(-120), truncated: rows.length > 120, definitions: Object.fromEntries(metrics.map((m) => [m, SERIES_METRICS[m]])) };
    }
    case 'get_recommendations':
      return service.recommendations(asOf);
    case 'get_bottlenecks':
      return service.bottlenecks(asOf);
    case 'compare_periods':
      if (args.campaign_id && !service.store.get('campaigns', args.campaign_id)) throw new Error(`Unknown campaign_id ${args.campaign_id}`);
      return service.compare(asOf, args.window_days || 7, args.campaign_id || null);
    case 'simulate_budget_shift':
      return service.simulate(asOf, { from_campaign_id: args.from_campaign_id, to_campaign_id: args.to_campaign_id, amount_inr: Number(args.amount_inr) });
    case 'get_initiatives':
      return { as_of: asOf, initiatives: service.initiatives(asOf) };
    case 'list_tasks':
      return { as_of_for_overdue: asOf, tasks: service.tasks({ asOf, status: args.status, owner_id: args.owner_id, campaign_id: args.campaign_id }) };
    case 'query_data':
      return runQuery(service.index(), service.store, { ...args, as_of: asOf });
    case 'calculate': {
      const value = evaluate(String(args.expression));
      return { expression: args.expression, label: args.label || null, value: Math.round(value * 1e6) / 1e6 };
    }
    case 'get_data_dictionary':
      return dictionary(service, args.topic || 'all');
    case 'propose_actions': {
      if (!Array.isArray(args.actions) || args.actions.length === 0) throw new Error('actions must be a non-empty array');
      const validated = args.actions.map((a) => validateAction(service, a));
      const proposals = validated.map((v, i) => {
        const id = ctx.onAction({ ...v, rationale: args.rationale || null, evidence: args.actions[i].evidence || v.payload?.evidence || null });
        return { proposal_id: id, type: v.type, target: v.id || v.payload?.title, changes: v.payload };
      });
      return { status: 'AWAITING_USER_CONFIRMATION', message: 'Proposal cards are shown to the user. Nothing has changed yet. Tell the user to review and click Confirm or Reject.', proposals };
    }
    default:
      throw new Error(`Unknown tool ${name}`);
  }
}

export function summarizeToolResult(name, result) {
  try {
    switch (name) {
      case 'get_overview': return `KPIs as of ${result.as_of}: ${result.registrations_external} registrations, ${result.visitors.total} visitors, ₹${result.spend_inr.toLocaleString('en-IN')} spend`;
      case 'get_campaign_metrics': return `${result.campaigns.length} campaign scorecard(s) as of ${result.as_of}`;
      case 'get_funnel': return `Funnel as of ${result.as_of}${result.campaign_name ? ` for ${result.campaign_name}` : ''}`;
      case 'get_timeseries': return `${result.rows.length} ${result.granularity.startsWith('week') ? 'weekly' : 'daily'} rows`;
      case 'get_recommendations': return result.campaigns.map((c) => `${c.campaign_name}: ${c.decision}`).join(' · ');
      case 'get_bottlenecks': return `Biggest leak: ${result.biggest_stage_leak?.from} → ${result.biggest_stage_leak?.to} (−${result.biggest_stage_leak?.lost})`;
      case 'compare_periods': return `${result.current_period} vs ${result.previous_period}: registrations ${result.totals.change.registrations >= 0 ? '+' : ''}${result.totals.change.registrations}`;
      case 'simulate_budget_shift': return `${result.move}: net ${result.registrations.net >= 0 ? '+' : ''}${result.registrations.net} registrations (model estimate)`;
      case 'get_initiatives': return result.initiatives.map((i) => `${i.initiative_id} ${i.signal}`).join(' · ');
      case 'list_tasks': return `${result.tasks.length} task(s)`;
      case 'query_data': return result.results ? `${result.groups} group(s) from ${result.rows_scanned} rows in ${result.table}` : `${result.total_matching_rows} matching row(s) in ${result.table}`;
      case 'calculate': return `${result.label ? `${result.label}: ` : ''}${result.expression} = ${result.value}`;
      case 'get_data_dictionary': return 'Data dictionary, definitions and known gaps';
      case 'propose_actions': return `${result.proposals.length} proposal(s) awaiting confirmation`;
      default: return 'done';
    }
  } catch {
    return 'done';
  }
}

export { DEFAULT_SETTINGS, tableSchema };
