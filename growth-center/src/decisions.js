// Decision support built on top of an analytics snapshot:
//  - metric catalog (used by initiatives, the AI analyst and the UI)
//  - campaign recommendations: SCALE / MAINTAIN / FIX / STOP / INSUFFICIENT_DATA, with evidence
//  - bottleneck finder with opportunity sizing ("if this campaign converted at the blended rate, +N")
//  - period comparison (what is driving change)
//  - budget-shift simulator (explicit, assumption-labelled response curve)
//  - initiative (bet) evaluation against scale / stop thresholds

import { endOfDayMs, addDays, DAY_MS } from './time.js';
import { DEFAULT_SETTINGS } from './analytics.js';

const safeDiv = (a, b) => (b ? a / b : null);
const r4 = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 10000) / 10000);
const r2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 100) / 100);

// ------------------------------------------------------------------ aggregation over campaign rows
const COUNT_FIELDS = ['spend', 'impressions', 'clicks', 'landing_page_sessions', 'form_starts_anon', 'leads', 'started_registration', 'registrations', 'active_registrations', 'confirmed', 'waitlisted', 'interested', 'cancelled', 'confirmed_at_event_start', 'visitors', 'registered_visitors', 'brochure_downloads', 'questions_submitted', 'email_sent', 'email_opened', 'email_clicked', 'opted_out', 'abandoned_starts', 'budget_allocation_inr'];

export function aggregateCampaigns(snap, campaignIds) {
  const rows = campaignIds && campaignIds.length ? snap.campaigns.filter((c) => campaignIds.includes(c.campaign_id)) : snap.campaigns;
  const a = Object.fromEntries(COUNT_FIELDS.map((k) => [k, rows.reduce((s, c) => s + (c[k] || 0), 0)]));
  const startedRegistered = a.started_registration - a.abandoned_starts;
  a.rates = {
    ctr: r4(safeDiv(a.clicks, a.impressions)),
    click_to_session: r4(safeDiv(a.landing_page_sessions, a.clicks)),
    session_to_form_start: r4(safeDiv(a.form_starts_anon, a.landing_page_sessions)),
    lead_to_start: r4(safeDiv(a.started_registration, a.leads)),
    start_to_registration: r4(safeDiv(startedRegistered, a.started_registration)),
    lead_to_registration: r4(safeDiv(a.registrations, a.leads)),
    confirmation_rate: r4(safeDiv(a.confirmed, a.registrations)),
    cancellation_rate: r4(safeDiv(a.cancelled, a.registrations)),
    attendance_rate: r4(safeDiv(a.registered_visitors, a.registrations)),
    show_up_rate: r4(safeDiv(a.registered_visitors, a.confirmed_at_event_start)),
    opt_out_rate: r4(safeDiv(a.opted_out, a.leads)),
    email_open_rate: r4(safeDiv(a.email_opened, a.email_sent)),
    email_click_rate: r4(safeDiv(a.email_clicked, a.email_sent)),
  };
  a.costs = {
    cost_per_lead: r2(safeDiv(a.spend, a.leads)),
    cost_per_registration: r2(safeDiv(a.spend, a.registrations)),
    cost_per_visitor: r2(safeDiv(a.spend, a.visitors)),
  };
  a.campaign_ids = rows.map((c) => c.campaign_id);
  return a;
}

// ------------------------------------------------------------------ metric catalog
const rate = (k) => (snap, ids) => aggregateCampaigns(snap, ids).rates[k];
const cost = (k) => (snap, ids) => aggregateCampaigns(snap, ids).costs[k];
const count = (k) => (snap, ids) => aggregateCampaigns(snap, ids)[k];

export const METRICS = {
  leads: { label: 'Identified campaign leads', unit: 'count', better: 'up', compute: count('leads') },
  registrations: { label: 'External registrations', unit: 'count', better: 'up', compute: count('registrations') },
  confirmed: { label: 'Currently confirmed registrations', unit: 'count', better: 'up', compute: count('confirmed') },
  visitors: { label: 'Verified external visitors (campaign-attributed)', unit: 'count', better: 'up', compute: count('visitors') },
  spend: { label: 'Net spend', unit: 'inr', better: 'down', compute: count('spend') },
  ctr: { label: 'Click-through rate', unit: 'pct', better: 'up', compute: rate('ctr') },
  session_to_form_start: { label: 'Session → form start', unit: 'pct', better: 'up', compute: rate('session_to_form_start') },
  lead_to_start: { label: 'Lead → started registration', unit: 'pct', better: 'up', compute: rate('lead_to_start') },
  start_to_registration: { label: 'Started → completed registration', unit: 'pct', better: 'up', compute: rate('start_to_registration') },
  lead_to_registration: { label: 'Lead → registration', unit: 'pct', better: 'up', compute: rate('lead_to_registration') },
  lead_to_registration_matured: { label: 'Lead → registration (matured leads)', unit: 'pct', better: 'up', compute: (snap, ids) => { const rows = ids && ids.length ? snap.campaigns.filter((c) => ids.includes(c.campaign_id)) : snap.campaigns; const ml = rows.reduce((s, c) => s + c.matured_leads, 0); return ml ? r4(rows.reduce((s, c) => s + c.matured_registered, 0) / ml) : null; } },
  engagement_rate: { label: 'Leads downloading the programme', unit: 'pct', better: 'up', compute: (snap, ids) => { const a = aggregateCampaigns(snap, ids); return r4(safeDiv(a.brochure_downloads, a.leads)); } },
  confirmation_rate: { label: 'Registrations currently confirmed', unit: 'pct', better: 'up', compute: rate('confirmation_rate') },
  cancellation_rate: { label: 'Registrations cancelled', unit: 'pct', better: 'down', compute: rate('cancellation_rate') },
  attendance_rate: { label: 'Registration → verified attendance', unit: 'pct', better: 'up', compute: rate('attendance_rate') },
  show_up_rate: { label: 'Confirmed at event start → attended', unit: 'pct', better: 'up', compute: rate('show_up_rate') },
  opt_out_rate: { label: 'Nurture opt-out rate (per lead)', unit: 'pct', better: 'down', compute: rate('opt_out_rate') },
  email_click_rate: { label: 'Nurture email click rate', unit: 'pct', better: 'up', compute: rate('email_click_rate') },
  cost_per_lead: { label: 'Cost per lead', unit: 'inr', better: 'down', compute: cost('cost_per_lead') },
  cost_per_registration: { label: 'Cost per registration', unit: 'inr', better: 'down', compute: cost('cost_per_registration') },
  cost_per_visitor: { label: 'Cost per verified visitor', unit: 'inr', better: 'down', compute: cost('cost_per_visitor') },
  referral_k: {
    label: 'Referral k-factor (referral regs per other reg)', unit: 'ratio', better: 'up',
    compute: (snap, ids) => {
      const refIds = ids && ids.length ? ids : snap.campaigns.filter((c) => c.channel === 'referrals').map((c) => c.campaign_id);
      const ref = aggregateCampaigns(snap, refIds).registrations;
      return r4(safeDiv(ref, snap.totals.registrations - ref));
    },
  },
  budget_utilization: {
    label: 'Spend ÷ allocated budget', unit: 'pct', better: 'neutral',
    compute: (snap, ids) => { const a = aggregateCampaigns(snap, ids); return r4(safeDiv(a.spend, a.budget_allocation_inr)); },
  },
};

export function metricValue(snap, metricId, campaignIds) {
  const m = METRICS[metricId];
  if (!m) throw new Error(`Unknown metric "${metricId}". Known: ${Object.keys(METRICS).join(', ')}`);
  return m.compute(snap, campaignIds);
}

// ------------------------------------------------------------------ recommendations
export function recommendCampaigns(snap, settings = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const B = snap.totals;
  const blended = {
    cpr: B.costs.cost_per_registration,
    l2r: B.rates.lead_to_registration_matured ?? B.rates.lead_to_registration,
    l2r_raw: B.rates.lead_to_registration,
    engagement: B.rates.engagement_rate,
    att: B.rates.attendance_rate,
    opt: B.rates.opt_out_rate,
  };
  const eventStarted = snap.phase.name === 'event' || snap.phase.name === 'post-event';
  const out = snap.campaigns.map((c) => {
    const reasons = [];
    const add = (metric, value, benchmark, verdict, text) => reasons.push({ metric, value, benchmark, verdict, text });
    const cpr = c.costs.cost_per_registration;
    if (c.leads < s.min_leads_for_decision || c.registrations === 0) {
      return base(c, 'INSUFFICIENT_DATA', [{ metric: 'leads', value: c.leads, benchmark: s.min_leads_for_decision, verdict: 'insufficient', text: `Only ${c.leads} identified leads so far (minimum ${s.min_leads_for_decision} before judging conversion).` }], ['Keep running at current budget until the minimum sample is reached.']);
    }
    const cprRatio = cpr !== null && blended.cpr ? cpr / blended.cpr : null;
    // Conversion is judged on MATURED leads (first seen >= maturity_days ago) so young campaigns are not penalised
    // for leads that have not had time to register (right-censoring). Falls back to raw when the matured cohort is small.
    const useMatured = c.matured_leads >= s.min_leads_for_decision && c.rates.lead_to_registration_matured !== null;
    const l2r = useMatured ? c.rates.lead_to_registration_matured : c.rates.lead_to_registration;
    const l2rBench = useMatured ? blended.l2r : blended.l2r_raw;
    const l2rLabel = useMatured ? `Lead→registration (leads ≥${s.maturity_days}d old)` : 'Lead→registration';
    const convGap = (l2r - l2rBench) * 100;
    const optOut = c.rates.opt_out_rate ?? 0;
    const attGap = eventStarted && c.rates.attendance_rate !== null && blended.att !== null ? (c.rates.attendance_rate - blended.att) * 100 : null;
    let severe = 0; let warn = 0; let good = 0;
    if (cprRatio !== null && c.spend >= s.min_spend_for_cost_decision) {
      if (cprRatio >= s.stop_cpr_ratio) { severe++; add('cost_per_registration', cpr, blended.cpr, 'severe', `Cost per registration ₹${Math.round(cpr)} is ${cprRatio.toFixed(2)}× the blended ₹${Math.round(blended.cpr)} (stop threshold ${s.stop_cpr_ratio}×).`); }
      else if (cprRatio <= s.scale_cpr_ratio) { good++; add('cost_per_registration', cpr, blended.cpr, 'good', `Cost per registration ₹${Math.round(cpr)} is ${cprRatio.toFixed(2)}× blended ₹${Math.round(blended.cpr)} (scale threshold ≤ ${s.scale_cpr_ratio}×).`); }
      else add('cost_per_registration', cpr, blended.cpr, cprRatio > 1.2 ? 'warn' : 'ok', `Cost per registration ₹${Math.round(cpr)} vs blended ₹${Math.round(blended.cpr)} (${cprRatio.toFixed(2)}×).`);
      if (cprRatio > 1.2 && cprRatio < s.stop_cpr_ratio) warn++;
    }
    if (convGap <= -s.stop_conversion_gap_pp) { severe++; add('lead_to_registration', l2r, l2rBench, 'severe', `${l2rLabel} ${(l2r * 100).toFixed(1)}% is ${Math.abs(convGap).toFixed(1)}pp below blended ${(l2rBench * 100).toFixed(1)}%.`); }
    else if (convGap <= -s.fix_conversion_gap_pp) { warn++; add('lead_to_registration', l2r, l2rBench, 'warn', `${l2rLabel} ${(l2r * 100).toFixed(1)}% is ${Math.abs(convGap).toFixed(1)}pp below blended ${(l2rBench * 100).toFixed(1)}%.`); }
    else if (convGap >= 2) { good++; add('lead_to_registration', l2r, l2rBench, 'good', `${l2rLabel} ${(l2r * 100).toFixed(1)}% is ${convGap.toFixed(1)}pp above blended.`); }
    if (optOut >= s.stop_opt_out_rate) { severe++; add('opt_out_rate', optOut, blended.opt, 'severe', `Opt-out rate ${(optOut * 100).toFixed(1)}% of leads (stop threshold ${(s.stop_opt_out_rate * 100).toFixed(0)}%) — audience fatigue / poor fit.`); }
    else if (optOut >= s.fix_opt_out_rate) { warn++; add('opt_out_rate', optOut, blended.opt, 'warn', `Opt-out rate ${(optOut * 100).toFixed(1)}% of leads (watch threshold ${(s.fix_opt_out_rate * 100).toFixed(0)}%).`); }
    if (!eventStarted && c.rates.engagement_rate !== null && c.leads >= s.min_leads_for_decision && c.rates.engagement_rate < s.low_engagement_rate) {
      warn++; add('engagement_rate', c.rates.engagement_rate, blended.engagement, 'warn', `Only ${(c.rates.engagement_rate * 100).toFixed(1)}% of leads downloaded the programme (blended ${(blended.engagement * 100).toFixed(1)}%). Low engagement depth predicted weak attendance in 2025 (channels below ${(s.low_engagement_rate * 100).toFixed(0)}% attended at ~50%).`);
    }
    if (attGap !== null) {
      if (attGap <= -2 * s.fix_attendance_gap_pp) { severe++; add('attendance_rate', c.rates.attendance_rate, blended.att, 'severe', `Only ${(c.rates.attendance_rate * 100).toFixed(1)}% of registrants attended vs ${(blended.att * 100).toFixed(1)}% blended (${attGap.toFixed(1)}pp).`); }
      else if (attGap <= -s.fix_attendance_gap_pp) { warn++; add('attendance_rate', c.rates.attendance_rate, blended.att, 'warn', `Attendance ${(c.rates.attendance_rate * 100).toFixed(1)}% is ${Math.abs(attGap).toFixed(1)}pp below blended.`); }
      else if (attGap >= 2) { good++; add('attendance_rate', c.rates.attendance_rate, blended.att, 'good', `Attendance ${(c.rates.attendance_rate * 100).toFixed(1)}% is ${attGap.toFixed(1)}pp above blended.`); }
    }
    let decision = 'MAINTAIN';
    if (severe >= 2 || (cprRatio !== null && cprRatio >= s.stop_cpr_ratio && severe >= 1 && warn + severe >= 2)) decision = 'STOP';
    else if (severe >= 1 || warn >= 2) decision = 'FIX';
    else if (cprRatio !== null && cprRatio <= s.scale_cpr_ratio && convGap >= -2 && optOut < s.fix_opt_out_rate && (attGap === null || attGap >= -2)) decision = 'SCALE';
    else if (warn === 1) decision = 'FIX';
    return base(c, decision, reasons, suggest(decision, c, reasons));
  });
  const order = { STOP: 0, FIX: 1, SCALE: 2, MAINTAIN: 3, INSUFFICIENT_DATA: 4 };
  return {
    as_of: snap.as_of,
    blended: { cost_per_registration: blended.cpr, lead_to_registration: blended.l2r, attendance_rate: blended.att, opt_out_rate: blended.opt },
    thresholds: pick(s, ['maturity_days', 'low_engagement_rate', 'scale_cpr_ratio', 'stop_cpr_ratio', 'fix_conversion_gap_pp', 'stop_conversion_gap_pp', 'fix_opt_out_rate', 'stop_opt_out_rate', 'fix_attendance_gap_pp', 'min_leads_for_decision', 'min_spend_for_cost_decision']),
    note: 'Rules compare each campaign with the blended (all-campaign) benchmark at the same as-of date. Attribution is single-source; these are performance signals, not proof of causal lift.',
    campaigns: out.sort((a, b) => order[a.decision] - order[b.decision]),
  };

  function base(c, decision, reasonsArr, actions) {
    return {
      campaign_id: c.campaign_id,
      campaign_name: c.campaign_name,
      owner_name: c.owner_name,
      decision,
      key_numbers: { spend: c.spend, leads: c.leads, registrations: c.registrations, visitors: c.visitors, cost_per_registration: c.costs.cost_per_registration, cost_per_visitor: c.costs.cost_per_visitor, lead_to_registration: c.rates.lead_to_registration, attendance_rate: c.rates.attendance_rate, opt_out_rate: c.rates.opt_out_rate },
      reasons: reasonsArr,
      suggested_actions: actions,
    };
  }
}

function suggest(decision, c, reasons) {
  const failing = new Set(reasons.filter((r) => r.verdict === 'severe' || r.verdict === 'warn').map((r) => r.metric));
  const acts = [];
  if (decision === 'SCALE') {
    acts.push(`Increase ${c.campaign_name}'s budget in steps of ~20% and re-check cost per registration weekly (diminishing returns expected).`);
    acts.push('Protect quality: keep the lead→registration and attendance rates within 3pp of today while scaling.');
  }
  if (decision === 'STOP') acts.push(`Pause the broad/cold part of ${c.campaign_name}; keep only retargeting of warm audiences or pay-per-outcome deals, and move the freed budget to SCALE campaigns.`);
  if (failing.has('cost_per_registration')) acts.push('Cut the worst-performing audiences/placements first; cap bids; shift to pay-per-registration or pay-per-attendee terms.');
  if (failing.has('lead_to_registration')) acts.push('Shorten the registration form, add a one-tap WhatsApp completion, and retarget people who started but did not finish.');
  if (failing.has('opt_out_rate')) acts.push('Reduce message frequency and narrow targeting; suppress opted-out people from all nurture lists.');
  if (failing.has('engagement_rate')) acts.push('Send leads to the programme page / plan-your-day content before asking them to register; prioritise audiences that engage with the programme.');
  if (failing.has('attendance_rate')) acts.push('Add a T-7 reconfirmation + T-2 QR-pass reminder for this campaign\'s registrants; release unconfirmed seats to the waitlist.');
  if (decision === 'MAINTAIN') acts.push('Hold budget; watch the weekly trend for a scale or fix signal.');
  return acts;
}

function pick(o, keys) { return Object.fromEntries(keys.map((k) => [k, o[k]])); }

// ------------------------------------------------------------------ bottlenecks
export function findBottlenecks(snap) {
  const t = snap.totals;
  const eventStarted = snap.phase.name === 'event' || snap.phase.name === 'post-event';
  const f = snap.funnel.identified;
  const stageLeaks = [];
  // Before the event, attendance is not yet observable — the last step is not a leak.
  const lastStep = eventStarted ? f.length : f.length - 1;
  for (let i = 1; i < lastStep; i++) {
    stageLeaks.push({ from: f[i - 1].label, to: f[i].label, entered: f[i - 1].value, progressed: f[i].value, lost: f[i - 1].value - f[i].value, conversion: f[i].conversion_from_previous });
  }
  const blendedRates = t.rates;
  const steps = [
    { key: 'lead_to_start', label: 'Lead → started registration', denom: 'leads' },
    { key: 'start_to_registration', label: 'Started → registered', denom: 'started_registration' },
    { key: 'confirmation_rate', label: 'Registered → confirmed', denom: 'registrations' },
  ];
  if (eventStarted) steps.push({ key: 'attendance_rate', label: 'Registered → attended', denom: 'registrations' });
  const gaps = [];
  for (const c of snap.campaigns) {
    for (const st of steps) {
      const rate = c.rates[st.key];
      const b = blendedRates[st.key];
      const denom = c[st.denom];
      if (rate === null || b === null || !denom) continue;
      const lost = Math.round((b - rate) * denom);
      if (lost > 0) gaps.push({ campaign_id: c.campaign_id, campaign_name: c.campaign_name, step: st.label, rate, blended: b, base: denom, opportunity: lost, text: `${c.campaign_name}: ${st.label} ${(rate * 100).toFixed(1)}% vs ${(b * 100).toFixed(1)}% blended — +${lost} if it matched the blend.` });
    }
  }
  gaps.sort((a, b) => b.opportunity - a.opportunity);
  const operational = [
    { issue: 'Abandoned registration starts', count: t.abandoned_starts, detail: 'Identified people who opened the form but have no registration yet.' },
    { issue: 'Brochure downloaded, not registered', count: t.brochure_without_registration, detail: 'Warm interest without a registration.' },
    { issue: 'Clicked a reminder email, not registered', count: t.email_clickers_without_registration, detail: 'Strongest intent signal without completion.' },
    { issue: 'Registrations not yet confirmed (interested)', count: t.status.interested, detail: 'Status still "interested".' },
    { issue: 'Waitlisted registrations', count: t.status.waitlisted, detail: 'Could be released into confirmed seats.' },
    { issue: 'Cancelled registrations', count: t.status.cancelled, detail: 'Latest status cancelled.' },
    { issue: 'Opted out of nurture', count: t.opted_out, detail: 'Must be suppressed from further nurture messages.' },
  ];
  if (eventStarted) {
    operational.push({ issue: 'Registered no-shows', count: t.registered_no_shows, detail: 'Registered external people with no verified admission.' });
    operational.push({ issue: 'Gate: denied or pending admissions', count: t.gate.denied + t.gate.pending, detail: 'Admission attempts that were denied or left pending/unverified.' });
  }
  operational.sort((a, b) => (b.count || 0) - (a.count || 0));
  const biggestStage = [...stageLeaks].sort((a, b) => b.lost - a.lost)[0];
  return {
    as_of: snap.as_of,
    biggest_stage_leak: biggestStage,
    stage_leaks: stageLeaks,
    campaign_step_gaps: gaps.slice(0, 12),
    operational_leaks: operational,
    caveat: 'Opportunity sizes assume a campaign could reach the blended conversion rate at that step; they are directional, not causal estimates.',
  };
}

// ------------------------------------------------------------------ period comparison
export function comparePeriods(idx, asOf, windowDays = 7, campaignId = null) {
  const cutoff = endOfDayMs(asOf);
  const curStart = cutoff - windowDays * DAY_MS;
  const prevStart = curStart - windowDays * DAY_MS;
  const curFromDate = addDays(asOf, -windowDays + 1);
  const prevFromDate = addDays(asOf, -2 * windowDays + 1);
  const prevToDate = addDays(asOf, -windowDays);
  const rows = new Map(idx.campaigns.map((c) => [c.campaign_id, { campaign_id: c.campaign_id, campaign_name: c.campaign_name, current: blank(), previous: blank() }]));
  function blank() { return { leads: 0, registrations: 0, spend: 0, clicks: 0, cancellations: 0 }; }
  const bucket = (t) => (t > curStart && t <= cutoff ? 'current' : t > prevStart && t <= curStart ? 'previous' : null);
  for (const p of idx.people.values()) {
    if (p.person_type !== 'external' || p.first_touch_source !== 'campaign') continue;
    const b = bucket(p._t); const r = rows.get(p.first_campaign_id);
    if (b && r) r[b].leads++;
  }
  const seen = new Set();
  for (const g of idx.regs) {
    if (g._type !== 'external' || seen.has(g.person_id)) continue;
    seen.add(g.person_id);
    const b = bucket(g._t); const r = rows.get(g.campaign_id);
    if (b && r) r[b].registrations++;
  }
  for (const d of idx.daily) {
    const r = rows.get(d.campaign_id); if (!r) continue;
    const b = d.activity_date >= curFromDate && d.activity_date <= asOf ? 'current' : d.activity_date >= prevFromDate && d.activity_date <= prevToDate ? 'previous' : null;
    if (b) { r[b].spend += d.marketing_spend_inr || 0; r[b].clicks += d.clicks || 0; }
  }
  for (const [regId, versions] of idx.histByReg) {
    const reg = idx.regById.get(regId);
    if (!reg || reg._type !== 'external') continue;
    for (const v of versions) if (v.status === 'cancelled') { const b = bucket(v._t); const r = rows.get(reg.campaign_id); if (b && r) r[b].cancellations++; }
  }
  let list = [...rows.values()];
  if (campaignId) list = list.filter((r) => r.campaign_id === campaignId);
  const total = { current: blank(), previous: blank() };
  for (const r of list) for (const k of Object.keys(total.current)) { total.current[k] += r.current[k]; total.previous[k] += r.previous[k]; }
  const regChange = total.current.registrations - total.previous.registrations;
  for (const r of list) {
    r.change = Object.fromEntries(Object.keys(r.current).map((k) => [k, r.current[k] - r.previous[k]]));
    r.pct_change_registrations = r.previous.registrations ? r4(r.change.registrations / r.previous.registrations) : null;
    r.share_of_registration_change = regChange ? r4(r.change.registrations / regChange) : null;
    // Spend posts in batches (invoices), so a window with no posting has no meaningful cost per registration.
    r.cpr_current = r.current.registrations && r.current.spend > 0 ? r2(r.current.spend / r.current.registrations) : null;
    r.cpr_previous = r.previous.registrations && r.previous.spend > 0 ? r2(r.previous.spend / r.previous.registrations) : null;
  }
  list.sort((a, b) => Math.abs(b.change.registrations) - Math.abs(a.change.registrations));
  return {
    as_of: asOf,
    window_days: windowDays,
    current_period: `${curFromDate} → ${asOf}`,
    previous_period: `${prevFromDate} → ${prevToDate}`,
    totals: { ...total, change: Object.fromEntries(Object.keys(total.current).map((k) => [k, total.current[k] - total.previous[k]])) },
    by_campaign: list,
    note: 'Registrations counted by registered_at date; spend by activity_date (posted in batches, so short-window cost per registration is noisy — prefer 14–28 day windows for cost questions); cancellations by status-change date.',
  };
}

// ------------------------------------------------------------------ budget-shift simulator
export function simulateBudgetShift(snap, { from_campaign_id, to_campaign_id, amount_inr }, settings = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const from = snap.campaigns.find((c) => c.campaign_id === from_campaign_id);
  const to = snap.campaigns.find((c) => c.campaign_id === to_campaign_id);
  if (!from || !to) throw new Error('Unknown campaign id');
  if (!(amount_inr > 0)) throw new Error('amount_inr must be positive');
  if (from.spend <= 0 || to.spend <= 0) throw new Error('Both campaigns need positive spend to calibrate the response curve');
  if (amount_inr >= from.spend) throw new Error(`Cannot move ₹${amount_inr}: ${from.campaign_name} has spent only ₹${from.spend} so far`);
  const beta = s.spend_elasticity;
  const eventStarted = snap.phase.name === 'event' || snap.phase.name === 'post-event';
  const attFrom = eventStarted ? from.rates.attendance_rate : s.expected_show_up_rate;
  const attTo = eventStarted ? to.rates.attendance_rate : s.expected_show_up_rate;
  const lostRegs = from.registrations * (1 - ((from.spend - amount_inr) / from.spend) ** beta);
  const gainedRegs = to.registrations * (((to.spend + amount_inr) / to.spend) ** beta - 1);
  return {
    as_of: snap.as_of,
    move: `₹${amount_inr.toLocaleString('en-IN')} from ${from.campaign_name} to ${to.campaign_name}`,
    registrations: { lost: Math.round(lostRegs), gained: Math.round(gainedRegs), net: Math.round(gainedRegs - lostRegs) },
    visitors: { lost: Math.round(lostRegs * attFrom), gained: Math.round(gainedRegs * attTo), net: Math.round(gainedRegs * attTo - lostRegs * attFrom) },
    method: `MODEL ESTIMATE (not observed data): registrations scale with spend^${beta} (diminishing returns, ASSUMPTION), calibrated on each campaign's own spend and registrations to date. Visitors use ${eventStarted ? "each campaign's actual attendance rate" : `the assumed show-up rate ${s.expected_show_up_rate}`}.`,
    inputs: {
      from: { spend: from.spend, registrations: from.registrations, cost_per_registration: from.costs.cost_per_registration },
      to: { spend: to.spend, registrations: to.registrations, cost_per_registration: to.costs.cost_per_registration },
      elasticity: beta,
    },
  };
}

// ------------------------------------------------------------------ initiatives (bets)
export function evaluateInitiatives(snap, initiatives) {
  return initiatives.map((it) => {
    const ids = String(it.campaign_ids || '').split(',').map((x) => x.trim()).filter(Boolean);
    let value = null; let error = null;
    try { value = metricValue(snap, it.kpi_metric, ids); } catch (e) { error = e.message; }
    const m = METRICS[it.kpi_metric];
    let signal = 'NO_DATA';
    if (value !== null && value !== undefined && m) {
      const lowerBetter = m.better === 'down';
      const scale = it.scale_threshold; const stop = it.stop_threshold;
      if (scale !== null && scale !== undefined && (lowerBetter ? value <= scale : value >= scale)) signal = 'SCALE';
      else if (stop !== null && stop !== undefined && (lowerBetter ? value >= stop : value <= stop)) signal = 'STOP';
      else signal = 'ITERATE';
    }
    return { ...it, kpi_label: m?.label ?? it.kpi_metric, kpi_unit: m?.unit ?? null, kpi_better: m?.better ?? null, kpi_value: value, signal, error };
  });
}
