// Analytics engine — the single source of truth for the dashboard, decision rules and AI analyst.
//
// Core rule (from the dataset guidance): an as-of DATE means the END of that day in IST, every
// history table uses its latest version effective at/before that cutoff, and nothing that happens
// later may leak into the snapshot.
//
// Metric definitions (also exposed through the data dictionary):
//  identified_external   distinct people with person_type=external and first_seen_at <= cutoff
//  leads                 identified external people whose first touch is a campaign (campaign-sourced)
//  registrations         distinct EXTERNAL people with a registration created <= cutoff
//                        (internal registrations are excluded and reported separately)
//  status_*              registration status = latest registration_history version <= cutoff
//  visitors              distinct EXTERNAL people with an admitted + verified check-in <= cutoff
//  registered_visitors   visitors whose admission is linked to a registration
//  walk_in_visitors      visitors with no registration (unattributed)
//  spend                 sum of net marketing_spend_inr for activity_date <= as-of date
//  attribution           registrations/visitors -> recorded acquisition campaign (registration.campaign_id,
//                        check-in campaign_id). Single-source attribution, not causal lift.

import { toMs, endOfDayMs, dateRange, addDays, diffDays, msToDateIST, DAY_MS, weekStart } from './time.js';

export const DEFAULT_SETTINGS = {
  run_rate_window_days: 14,
  expected_show_up_rate: 0.7, // ASSUMPTION used only for pre-event visitor projections
  expected_walk_ins: 100, // ASSUMPTION used only for pre-event visitor projections
  spend_elasticity: 0.7, // ASSUMPTION for budget what-if: registrations ∝ spend^elasticity
  maturity_days: 14, // leads younger than this have not had time to register (p90 lead->registration lag in 2025 = 13 days)
  min_leads_for_decision: 40,
  low_engagement_rate: 0.4, // share of leads downloading the programme; 2025 channels below 40% attended at ~50%
  min_spend_for_cost_decision: 3000,
  scale_cpr_ratio: 0.8, // scale if campaign cost/registration <= 0.8 x blended
  stop_cpr_ratio: 1.6, // stop/rethink if cost/registration >= 1.6 x blended
  fix_conversion_gap_pp: 5, // fix if lead->registration conversion is >= 5pp below blended
  stop_conversion_gap_pp: 12,
  fix_opt_out_rate: 0.06,
  stop_opt_out_rate: 0.1,
  fix_attendance_gap_pp: 5, // post-event: registration->attendance >= 5pp below blended
};

const byStr = (k) => (a, b) => String(a[k]).localeCompare(String(b[k]));
const safeDiv = (a, b) => (b ? a / b : null);
const round = (x, d = 4) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

export function buildIndex(data) {
  const ev = data.event?.[0] || {};
  const event = {
    name: ev.event_name || 'Event',
    start_ms: toMs(ev.event_starts_at),
    end_ms: toMs(ev.event_ends_at),
    starts_at: ev.event_starts_at,
    ends_at: ev.event_ends_at,
    start_date: ev.event_starts_at ? ev.event_starts_at.slice(0, 10) : null,
    end_date: ev.event_ends_at ? ev.event_ends_at.slice(0, 10) : null,
    history_start: ev.history_start,
    history_end: ev.history_end,
    currency: ev.currency || 'INR',
  };
  const campaigns = [...(data.campaigns || [])].sort(byStr('campaign_id'));
  const campaignById = new Map(campaigns.map((c) => [c.campaign_id, c]));
  const targets = (data.targets || []).map((t) => ({ ...t, _t: toMs(t.effective_at) })).sort((a, b) => a._t - b._t);

  const people = new Map();
  for (const p of data.people || []) people.set(p.person_id, { ...p, _t: toMs(p.first_seen_at) });
  const typeOf = (pid) => people.get(pid)?.person_type ?? 'unknown';

  const daily = (data.campaign_daily || []).filter((r) => r.activity_date);
  const regs = (data.registrations || []).map((r) => ({ ...r, _t: toMs(r.registered_at), _type: typeOf(r.person_id) }));
  const regById = new Map(regs.map((r) => [r.registration_id, r]));

  const histByReg = new Map();
  for (const h of data.registration_history || []) {
    const t = toMs(h.effective_at);
    if (Number.isNaN(t)) continue;
    if (!histByReg.has(h.registration_id)) histByReg.set(h.registration_id, []);
    histByReg.get(h.registration_id).push({ status: h.status, _t: t, history_id: h.history_id });
  }
  for (const arr of histByReg.values()) arr.sort((a, b) => a._t - b._t || String(a.history_id).localeCompare(String(b.history_id)));

  const interactions = (data.interactions || []).map((i) => ({ ...i, _t: toMs(i.occurred_at), _type: typeOf(i.person_id) }));
  const checkins = (data.checkins || []).map((c) => ({ ...c, _t: toMs(c.occurred_at), _type: typeOf(c.person_id) }));

  // Data coverage: earliest date with any activity, latest date with any record.
  let firstActivity = null;
  for (const r of daily) if (!firstActivity || r.activity_date < firstActivity) firstActivity = r.activity_date;

  return { event, campaigns, campaignById, targets, people, daily, regs, regById, histByReg, interactions, checkins, firstActivity, typeOf };
}

/** Latest registration status effective at or before cutoff (null if no version yet). */
export function statusAt(idx, registrationId, cutoffMs) {
  const arr = idx.histByReg.get(registrationId);
  if (!arr) return null;
  let s = null;
  for (const v of arr) {
    if (v._t <= cutoffMs) s = v.status;
    else break;
  }
  return s;
}

export function targetAt(idx, cutoffMs) {
  let t = null;
  for (const v of idx.targets) if (v._t <= cutoffMs) t = v;
  return t;
}

function emptyAcc(c) {
  return {
    campaign_id: c.campaign_id,
    campaign_name: c.campaign_name,
    channel: c.channel ?? null,
    owner_id: c.owner_id ?? null,
    owner_name: c.owner_name ?? null,
    status: c.status ?? null,
    budget_allocation_inr: c.budget_allocation_inr ?? null,
    planned_start: c.planned_start_at ? c.planned_start_at.slice(0, 10) : null,
    planned_end: c.planned_end_at ? c.planned_end_at.slice(0, 10) : null,
    first_activity: null,
    last_activity: null,
    active_days: 0,
    spend: 0,
    impressions: 0,
    clicks: 0,
    reach_sum: 0,
    sessions: 0,
    form_starts_anon: 0,
    leads: 0,
    maturedLeads: new Set(),
    started: new Set(),
    brochure: new Set(),
    questions: new Set(),
    email_sent: 0,
    email_opened: 0,
    email_clicked: 0,
    opted_out: new Set(),
    regPeople: new Set(),
    status_counts: { interested: 0, confirmed: 0, waitlisted: 0, cancelled: 0, unknown: 0 },
    confirmed_at_event: 0,
    visitors: new Set(),
    registered_visitors: new Set(),
  };
}

function finalizeAcc(a) {
  const registrations = a.regPeople.size;
  const started = a.started.size;
  const visitors = a.visitors.size;
  const regVisitors = a.registered_visitors.size;
  const active = a.status_counts.interested + a.status_counts.confirmed + a.status_counts.waitlisted;
  return {
    campaign_id: a.campaign_id,
    campaign_name: a.campaign_name,
    channel: a.channel,
    owner_id: a.owner_id,
    owner_name: a.owner_name,
    status: a.status,
    budget_allocation_inr: a.budget_allocation_inr,
    planned_start: a.planned_start,
    planned_end: a.planned_end,
    first_activity: a.first_activity,
    last_activity: a.last_activity,
    active_days: a.active_days,
    spend: a.spend,
    impressions: a.impressions,
    clicks: a.clicks,
    reach_sum: a.reach_sum,
    landing_page_sessions: a.sessions,
    form_starts_anon: a.form_starts_anon,
    leads: a.leads,
    started_registration: started,
    registrations,
    active_registrations: active,
    confirmed: a.status_counts.confirmed,
    waitlisted: a.status_counts.waitlisted,
    interested: a.status_counts.interested,
    cancelled: a.status_counts.cancelled,
    confirmed_at_event_start: a.confirmed_at_event,
    visitors,
    registered_visitors: regVisitors,
    brochure_downloads: a.brochure.size,
    questions_submitted: a.questions.size,
    email_sent: a.email_sent,
    email_opened: a.email_opened,
    email_clicked: a.email_clicked,
    opted_out: a.opted_out.size,
    abandoned_starts: Math.max(0, started - countIntersect(a.started, a.regPeople)),
    matured_leads: a.maturedLeads.size,
    matured_registered: countIntersect(a.maturedLeads, a.regPeople),
    rates: {
      ctr: round(safeDiv(a.clicks, a.impressions)),
      click_to_session: round(safeDiv(a.sessions, a.clicks)),
      session_to_form_start: round(safeDiv(a.form_starts_anon, a.sessions)),
      lead_to_start: round(safeDiv(started, a.leads)),
      start_to_registration: round(safeDiv(countIntersect(a.started, a.regPeople), started)),
      lead_to_registration: round(safeDiv(registrations, a.leads)),
      lead_to_registration_matured: round(safeDiv(countIntersect(a.maturedLeads, a.regPeople), a.maturedLeads.size)),
      engagement_rate: round(safeDiv(a.brochure.size, a.leads)),
      confirmation_rate: round(safeDiv(a.status_counts.confirmed, registrations)),
      cancellation_rate: round(safeDiv(a.status_counts.cancelled, registrations)),
      attendance_rate: round(safeDiv(regVisitors, registrations)),
      show_up_rate: round(safeDiv(regVisitors, a.confirmed_at_event)),
      opt_out_rate: round(safeDiv(a.opted_out.size, a.leads)),
      email_open_rate: round(safeDiv(a.email_opened, a.email_sent)),
      email_click_rate: round(safeDiv(a.email_clicked, a.email_sent)),
    },
    costs: {
      cost_per_lead: round(safeDiv(a.spend, a.leads), 2),
      cost_per_registration: round(safeDiv(a.spend, registrations), 2),
      cost_per_visitor: round(safeDiv(a.spend, visitors), 2),
      cost_per_click: round(safeDiv(a.spend, a.clicks), 2),
    },
    budget_utilization: round(safeDiv(a.spend, a.budget_allocation_inr)),
  };
}

function countIntersect(a, b) {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}

/**
 * Full as-of snapshot. `filterCampaignIds` (optional array) restricts totals to those campaigns.
 */
export function computeSnapshot(idx, asOf, settings = DEFAULT_SETTINGS) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const cutoff = endOfDayMs(asOf);
  const maturityCut = cutoff - s.maturity_days * DAY_MS;
  const evStart = idx.event.start_ms;
  const statusCut = Number.isNaN(evStart) ? cutoff : Math.min(cutoff, evStart);

  const accs = new Map(idx.campaigns.map((c) => [c.campaign_id, emptyAcc(c)]));
  const accFor = (cid) => {
    if (!cid) return null;
    if (!accs.has(cid)) accs.set(cid, emptyAcc({ campaign_id: cid, campaign_name: `Unknown campaign ${cid}` }));
    return accs.get(cid);
  };

  // --- Anonymous marketing activity + spend
  const activeDays = new Map();
  for (const r of idx.daily) {
    if (r.activity_date > asOf) continue;
    const a = accFor(r.campaign_id);
    if (!a) continue;
    a.spend += r.marketing_spend_inr || 0;
    a.impressions += r.impressions || 0;
    a.clicks += r.clicks || 0;
    a.reach_sum += r.reported_reach || 0;
    a.sessions += r.landing_page_sessions || 0;
    a.form_starts_anon += r.registration_starts || 0;
    const hasActivity = (r.impressions || 0) + (r.clicks || 0) + (r.landing_page_sessions || 0) > 0;
    if (hasActivity) {
      if (!a.first_activity || r.activity_date < a.first_activity) a.first_activity = r.activity_date;
      if (!a.last_activity || r.activity_date > a.last_activity) a.last_activity = r.activity_date;
      const key = `${r.campaign_id}|${r.activity_date}`;
      if (!activeDays.has(key)) { activeDays.set(key, true); a.active_days++; }
    }
  }

  // --- People
  const peopleCounts = { external: 0, internal: 0, staff: 0, test: 0, unknown: 0 };
  let leadsTotal = 0;
  let walkInIdentified = 0;
  for (const p of idx.people.values()) {
    if (!(p._t <= cutoff)) continue;
    peopleCounts[p.person_type in peopleCounts ? p.person_type : 'unknown']++;
    if (p.person_type !== 'external') continue;
    if (p.first_touch_source === 'campaign') {
      leadsTotal++;
      const a = accFor(p.first_campaign_id);
      if (a) { a.leads++; if (p._t <= maturityCut) a.maturedLeads.add(p.person_id); }
    } else if (p.first_touch_source === 'walk_in') walkInIdentified++;
  }

  // --- Identified engagement
  const allStarted = new Set();
  const allBrochure = new Set();
  const allEmailClicked = new Set();
  const allOptedOut = new Set();
  for (const i of idx.interactions) {
    if (!(i._t <= cutoff) || i._type !== 'external') continue;
    const a = accFor(i.campaign_id);
    if (!a) continue;
    switch (i.event_type) {
      case 'registration_start': a.started.add(i.person_id); allStarted.add(i.person_id); break;
      case 'brochure_download': a.brochure.add(i.person_id); allBrochure.add(i.person_id); break;
      case 'event_question_submitted': a.questions.add(i.person_id); break;
      case 'nurture_email_sent': a.email_sent++; break;
      case 'nurture_email_opened': a.email_opened++; break;
      case 'nurture_email_clicked': a.email_clicked++; allEmailClicked.add(i.person_id); break;
      case 'opted_out': a.opted_out.add(i.person_id); allOptedOut.add(i.person_id); break;
      default: break;
    }
  }

  // --- Registrations (external only; internal reported separately)
  const registeredPeople = new Set();
  const regCampaignByPerson = new Map();
  let internalRegs = 0;
  const statusTotals = { interested: 0, confirmed: 0, waitlisted: 0, cancelled: 0, unknown: 0 };
  let confirmedAtEvent = 0;
  for (const r of idx.regs) {
    if (!(r._t <= cutoff)) continue;
    if (r._type !== 'external') { internalRegs++; continue; }
    if (registeredPeople.has(r.person_id)) continue; // distinct people
    registeredPeople.add(r.person_id);
    regCampaignByPerson.set(r.person_id, r.campaign_id);
    const a = accFor(r.campaign_id);
    const st = statusAt(idx, r.registration_id, cutoff) || 'unknown';
    statusTotals[st in statusTotals ? st : 'unknown']++;
    const stEv = statusAt(idx, r.registration_id, statusCut);
    if (stEv === 'confirmed') confirmedAtEvent++;
    if (a) {
      a.regPeople.add(r.person_id);
      a.status_counts[st in a.status_counts ? st : 'unknown']++;
      if (stEv === 'confirmed') a.confirmed_at_event++;
    }
  }

  // --- Check-ins
  const visitors = new Set();
  const registeredVisitors = new Set();
  const walkInVisitors = new Set();
  const firstAdmission = new Map();
  const gate = { admissions: 0, verified_admissions: 0, denied: 0, pending: 0, unverified: 0, non_external_admissions: 0, manual: 0, scanner: 0 };
  const visitorsByDay = {};
  for (const c of idx.checkins) {
    if (!(c._t <= cutoff)) continue;
    gate.admissions++;
    if (c.source === 'manual') gate.manual++; else if (c.source === 'scanner') gate.scanner++;
    if (c.result === 'denied') gate.denied++;
    if (c.result === 'pending') gate.pending++;
    if (c.verification !== 'verified') gate.unverified++;
    if (c.result !== 'admitted' || c.verification !== 'verified') continue;
    gate.verified_admissions++;
    if (c._type !== 'external') { gate.non_external_admissions++; continue; }
    visitors.add(c.person_id);
    const day = msToDateIST(c._t);
    (visitorsByDay[day] ||= new Set()).add(c.person_id);
    if (!firstAdmission.has(c.person_id) || c._t < firstAdmission.get(c.person_id)) firstAdmission.set(c.person_id, c._t);
    const isRegistered = Boolean(c.registration_id) || registeredPeople.has(c.person_id);
    const cid = c.campaign_id || (c.registration_id ? idx.regById.get(c.registration_id)?.campaign_id : null) || regCampaignByPerson.get(c.person_id) || null;
    if (isRegistered) registeredVisitors.add(c.person_id); else walkInVisitors.add(c.person_id);
    const a = accFor(cid);
    if (a) { a.visitors.add(c.person_id); if (isRegistered) a.registered_visitors.add(c.person_id); }
  }

  // --- Totals
  const byCampaign = [...accs.values()].map(finalizeAcc);
  const sum = (k) => byCampaign.reduce((t, c) => t + (c[k] || 0), 0);
  const maturedLeads = sum('matured_leads');
  const maturedRegistered = sum('matured_registered');
  const spend = sum('spend');
  const startedAndRegistered = countIntersect(allStarted, registeredPeople);
  const target = targetAt(idx, cutoff);
  const totals = {
    identified_external: peopleCounts.external,
    identified_by_type: peopleCounts,
    leads: leadsTotal,
    walk_ins_identified: walkInIdentified,
    started_registration: allStarted.size,
    registrations: registeredPeople.size,
    internal_registrations_excluded: internalRegs,
    status: statusTotals,
    active_registrations: statusTotals.interested + statusTotals.confirmed + statusTotals.waitlisted,
    confirmed_at_event_start: confirmedAtEvent,
    visitors: visitors.size,
    registered_visitors: registeredVisitors.size,
    walk_in_visitors: walkInVisitors.size,
    visitors_by_day: Object.fromEntries(Object.entries(visitorsByDay).sort().map(([d, set]) => [d, set.size])),
    gate,
    spend,
    impressions: sum('impressions'),
    clicks: sum('clicks'),
    reach_sum: sum('reach_sum'),
    landing_page_sessions: sum('landing_page_sessions'),
    form_starts_anon: sum('form_starts_anon'),
    brochure_downloaders: allBrochure.size,
    opted_out: allOptedOut.size,
    abandoned_starts: allStarted.size - startedAndRegistered,
    brochure_without_registration: [...allBrochure].filter((p) => !registeredPeople.has(p)).length,
    email_clickers_without_registration: [...allEmailClicked].filter((p) => !registeredPeople.has(p)).length,
    registered_no_shows: Number.isNaN(evStart) || cutoff < evStart ? null : registeredPeople.size - registeredVisitors.size,
  };
  totals.matured_leads = maturedLeads;
  totals.maturity_days = s.maturity_days;
  totals.rates = {
    ctr: round(safeDiv(totals.clicks, totals.impressions)),
    click_to_session: round(safeDiv(totals.landing_page_sessions, totals.clicks)),
    session_to_form_start: round(safeDiv(totals.form_starts_anon, totals.landing_page_sessions)),
    lead_to_start: round(safeDiv(totals.started_registration, totals.leads)),
    start_to_registration: round(safeDiv(startedAndRegistered, totals.started_registration)),
    lead_to_registration: round(safeDiv(byCampaign.reduce((t, c) => t + c.registrations, 0), totals.leads)),
    lead_to_registration_matured: round(safeDiv(maturedRegistered, maturedLeads)),
    engagement_rate: round(safeDiv(totals.brochure_downloaders, totals.leads)),
    confirmation_rate: round(safeDiv(statusTotals.confirmed, totals.registrations)),
    cancellation_rate: round(safeDiv(statusTotals.cancelled, totals.registrations)),
    attendance_rate: round(safeDiv(totals.registered_visitors, totals.registrations)),
    show_up_rate: round(safeDiv(totals.registered_visitors, totals.confirmed_at_event_start)),
    opt_out_rate: round(safeDiv(totals.opted_out, totals.leads)),
    walk_in_share: round(safeDiv(totals.walk_in_visitors, totals.visitors)),
  };
  totals.costs = {
    cost_per_lead: round(safeDiv(spend, totals.leads), 2),
    cost_per_registration: round(safeDiv(spend, totals.registrations), 2),
    cost_per_visitor: round(safeDiv(spend, totals.visitors), 2),
  };
  byCampaign.forEach((c) => {
    c.share_of_registrations = round(safeDiv(c.registrations, totals.registrations));
    c.share_of_spend = round(safeDiv(c.spend, spend));
  });

  const phase = computePhase(idx, asOf, cutoff);
  const vsTarget = target
    ? {
        version: target.target_version,
        effective_at: target.effective_at,
        identified_external: progress(totals.identified_external, target.identified_external_people_goal),
        registrations: progress(totals.registrations, target.registration_goal),
        visitors: progress(totals.visitors, target.unique_external_visitors_goal),
        budget: progress(spend, target.marketing_budget_inr),
      }
    : null;

  const snapshot = {
    as_of: asOf,
    cutoff_ist: `${asOf}T23:59:59+05:30`,
    phase,
    event: idx.event,
    target: target ? stripPrivate(target) : null,
    vs_target: vsTarget,
    totals,
    campaigns: byCampaign,
    funnel: buildFunnel(totals, byCampaign, cutoff, evStart),
  };
  snapshot.pacing = computePacing(idx, snapshot, s);
  return snapshot;
}

function stripPrivate(o) {
  const r = {};
  for (const [k, v] of Object.entries(o)) if (!k.startsWith('_')) r[k] = v;
  return r;
}

function progress(actual, goal) {
  return { actual, goal: goal ?? null, attainment: goal ? round(actual / goal) : null, gap: goal !== null && goal !== undefined ? goal - actual : null };
}

function computePhase(idx, asOf, cutoff) {
  const ev = idx.event;
  let name;
  if (idx.firstActivity && asOf < idx.firstActivity) name = 'pre-launch';
  else if (cutoff < ev.start_ms) name = 'campaign';
  else if (asOf <= ev.end_date) name = 'event';
  else name = 'post-event';
  const daysToEvent = ev.start_date ? Math.max(0, diffDays(asOf, ev.start_date)) : null;
  return { name, days_to_event: daysToEvent, event_start_date: ev.start_date, event_end_date: ev.end_date };
}

function buildFunnel(t, byCampaign, cutoff, evStart) {
  const eventStarted = !Number.isNaN(evStart) && cutoff >= evStart;
  const steps = (arr) => arr.map((x, i) => ({ ...x, conversion_from_previous: i === 0 ? null : round(safeDiv(x.value, arr[i - 1].value)) }));
  return {
    anonymous: steps([
      { step: 'impressions', label: 'Impressions (events)', value: t.impressions },
      { step: 'clicks', label: 'Clicks (events)', value: t.clicks },
      { step: 'landing_page_sessions', label: 'Landing-page sessions', value: t.landing_page_sessions },
      { step: 'form_starts_anon', label: 'Form starts (anonymous events)', value: t.form_starts_anon },
    ]),
    identified: steps([
      { step: 'leads', label: 'Identified campaign leads', value: t.leads },
      { step: 'started_registration', label: 'Started registration', value: t.started_registration },
      { step: 'registrations', label: 'Registered (external people)', value: byCampaign.reduce((s, c) => s + c.registrations, 0) },
      {
        step: eventStarted ? 'confirmed_at_event_start' : 'confirmed',
        label: eventStarted ? 'Confirmed at event start' : 'Currently confirmed',
        value: eventStarted ? t.confirmed_at_event_start : t.status.confirmed,
      },
      { step: 'registered_visitors', label: 'Attended (verified, registered)', value: t.registered_visitors },
    ]),
    walk_in_visitors: t.walk_in_visitors,
    total_visitors: t.visitors,
    notes: [
      'Anonymous steps are event counts from campaign_daily, not unique people; they are not joined to the identified funnel.',
      'Identified funnel counts distinct external people; walk-ins add to total visitors outside this funnel.',
    ],
  };
}

function computePacing(idx, snap, s) {
  const asOf = snap.as_of;
  const cutoff = endOfDayMs(asOf);
  const W = Math.max(1, s.run_rate_window_days);
  const windowStart = cutoff - W * DAY_MS;
  let regsInWindow = 0;
  let leadsInWindow = 0;
  const seen = new Set();
  for (const r of idx.regs) {
    if (r._type !== 'external' || !(r._t <= cutoff) || r._t <= windowStart) continue;
    if (seen.has(r.person_id)) continue;
    seen.add(r.person_id);
    regsInWindow++;
  }
  for (const p of idx.people.values()) {
    if (p.person_type === 'external' && p.first_touch_source === 'campaign' && p._t <= cutoff && p._t > windowStart) leadsInWindow++;
  }
  const windowStartDate = addDays(asOf, -W + 1);
  let spendInWindow = 0;
  for (const r of idx.daily) if (r.activity_date >= windowStartDate && r.activity_date <= asOf) spendInWindow += r.marketing_spend_inr || 0;

  const daysLeft = snap.phase.days_to_event ?? 0;
  const regRate = regsInWindow / W;
  const leadRate = leadsInWindow / W;
  const spendRate = spendInWindow / W;
  const t = snap.totals;
  const target = snap.target;
  const preEvent = snap.phase.name === 'campaign' || snap.phase.name === 'pre-launch';
  const projRegs = preEvent ? Math.round(t.registrations + regRate * daysLeft) : t.registrations;
  const projIdentified = preEvent ? Math.round(t.identified_external + leadRate * daysLeft) : t.identified_external;
  const projVisitors = preEvent ? Math.round(projRegs * s.expected_show_up_rate + s.expected_walk_ins) : t.visitors;
  const projSpend = preEvent ? Math.round(t.spend + spendRate * daysLeft) : t.spend;
  const need = (goal, current) => (goal && daysLeft > 0 ? round(Math.max(0, goal - current) / daysLeft, 2) : null);
  const status = (proj, goal) => (!goal ? null : proj >= goal ? 'on_track' : proj >= 0.9 * goal ? 'at_risk' : 'off_track');
  return {
    window_days: W,
    days_to_event: daysLeft,
    run_rate: { registrations_per_day: round(regRate, 2), leads_per_day: round(leadRate, 2), spend_per_day: round(spendRate, 2) },
    required_rate: {
      registrations_per_day: target ? need(target.registration_goal, t.registrations) : null,
      leads_per_day: target ? need(target.identified_external_people_goal, t.identified_external) : null,
    },
    projection: {
      method: preEvent
        ? `Linear run-rate: current + (last ${W}-day average/day x ${daysLeft} days to event). Visitors = projected registrations x expected show-up rate (${s.expected_show_up_rate}, ASSUMPTION) + expected walk-ins (${s.expected_walk_ins}, ASSUMPTION).`
        : 'Event has started: projections equal actuals.',
      identified_external: projIdentified,
      identified_status: target ? status(projIdentified, target.identified_external_people_goal) : null,
      registrations: projRegs,
      visitors: projVisitors,
      spend: projSpend,
      registrations_status: target ? status(projRegs, target.registration_goal) : null,
      visitors_status: target ? status(projVisitors, target.unique_external_visitors_goal) : null,
      budget_status: target ? (projSpend > target.marketing_budget_inr ? 'over_budget_risk' : 'within_budget') : null,
      is_assumption_based: preEvent,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Time series

export const SERIES_METRICS = {
  registrations: 'New external registrations (by registered_at date)',
  leads: 'New identified campaign leads (by first_seen_at date)',
  identified_external: 'New identified external people incl. walk-ins',
  spend: 'Net marketing spend (INR)',
  impressions: 'Impressions (events)',
  clicks: 'Clicks (events)',
  landing_page_sessions: 'Landing-page sessions (events)',
  form_starts_anon: 'Anonymous form starts (events)',
  registration_starts_identified: 'Identified people starting registration (first start date)',
  cancellations: 'Registrations whose status changed to cancelled that day',
  confirmed_total: 'Registrations in confirmed status at end of day (level, not flow)',
  active_total: 'Registrations not cancelled at end of day (level, not flow)',
  visitors: 'New verified external visitors (first admission date)',
  opt_outs: 'People opting out of nurture email',
};

/**
 * Daily series from history start (or `from`) to asOf. Optional campaign filter.
 * Returns { dates, series: {metric: number[]}, cumulative: {metric: number[]} }.
 */
export function computeTimeseries(idx, asOf, { campaignId = null, from = null } = {}) {
  const start = from || idx.event.history_start || idx.firstActivity;
  const dates = dateRange(start, asOf);
  const pos = new Map(dates.map((d, i) => [d, i]));
  const zero = () => new Array(dates.length).fill(0);
  const S = Object.fromEntries(Object.keys(SERIES_METRICS).map((k) => [k, zero()]));
  const cutoff = endOfDayMs(asOf);
  const inCampaign = (cid) => !campaignId || cid === campaignId;
  const bump = (metric, dateStr, v = 1) => { const i = pos.get(dateStr); if (i !== undefined) S[metric][i] += v; };

  for (const r of idx.daily) {
    if (r.activity_date > asOf || !inCampaign(r.campaign_id)) continue;
    bump('spend', r.activity_date, r.marketing_spend_inr || 0);
    bump('impressions', r.activity_date, r.impressions || 0);
    bump('clicks', r.activity_date, r.clicks || 0);
    bump('landing_page_sessions', r.activity_date, r.landing_page_sessions || 0);
    bump('form_starts_anon', r.activity_date, r.registration_starts || 0);
  }
  for (const p of idx.people.values()) {
    if (p.person_type !== 'external' || !(p._t <= cutoff)) continue;
    const d = msToDateIST(p._t);
    if (!campaignId) bump('identified_external', d);
    if (p.first_touch_source === 'campaign' && inCampaign(p.first_campaign_id)) { bump('leads', d); if (campaignId) bump('identified_external', d); }
  }
  const firstStart = new Map();
  for (const i of idx.interactions) {
    if (i._type !== 'external' || !(i._t <= cutoff) || !inCampaign(i.campaign_id)) continue;
    if (i.event_type === 'registration_start') {
      if (!firstStart.has(i.person_id) || i._t < firstStart.get(i.person_id)) firstStart.set(i.person_id, i._t);
    } else if (i.event_type === 'opted_out') bump('opt_outs', msToDateIST(i._t));
  }
  for (const t of firstStart.values()) bump('registration_starts_identified', msToDateIST(t));

  const seen = new Set();
  const confirmedDiff = zero();
  const activeDiff = zero();
  const addLevel = (diff, fromIdx, toIdx, v) => { if (fromIdx < dates.length) { diff[fromIdx] += v; if (toIdx < dates.length) diff[toIdx] -= v; } };
  for (const r of idx.regs) {
    if (r._type !== 'external' || !(r._t <= cutoff) || !inCampaign(r.campaign_id) || seen.has(r.person_id)) continue;
    seen.add(r.person_id);
    bump('registrations', msToDateIST(r._t));
    const versions = (idx.histByReg.get(r.registration_id) || []).filter((v) => v._t <= cutoff);
    for (let k = 0; k < versions.length; k++) {
      const v = versions[k];
      const d = msToDateIST(v._t);
      const fromIdx = d < start ? 0 : pos.get(d);
      if (fromIdx === undefined) continue;
      // a later version on the same day overrides this one at end of day
      const next = versions[k + 1];
      const nextDay = next ? msToDateIST(next._t) : null;
      if (nextDay === d) continue;
      const toIdx = nextDay ? (pos.get(nextDay) ?? dates.length) : dates.length;
      if (v.status === 'confirmed') addLevel(confirmedDiff, fromIdx, toIdx, 1);
      if (v.status !== 'cancelled') addLevel(activeDiff, fromIdx, toIdx, 1);
      if (v.status === 'cancelled') bump('cancellations', d);
    }
  }
  let c1 = 0; let c2 = 0;
  for (let i = 0; i < dates.length; i++) { c1 += confirmedDiff[i]; c2 += activeDiff[i]; S.confirmed_total[i] = c1; S.active_total[i] = c2; }

  const firstAdm = new Map();
  for (const c of idx.checkins) {
    if (!(c._t <= cutoff) || c.result !== 'admitted' || c.verification !== 'verified' || c._type !== 'external') continue;
    const cid = c.campaign_id || (c.registration_id ? idx.regById.get(c.registration_id)?.campaign_id : null);
    if (campaignId && cid !== campaignId) continue;
    if (!firstAdm.has(c.person_id) || c._t < firstAdm.get(c.person_id)) firstAdm.set(c.person_id, c._t);
  }
  for (const t of firstAdm.values()) bump('visitors', msToDateIST(t));

  const cumulative = {};
  for (const [k, arr] of Object.entries(S)) {
    if (k === 'confirmed_total' || k === 'active_total') continue;
    let run = 0;
    cumulative[k] = arr.map((v) => (run += v));
  }
  return { dates, series: S, cumulative, campaign_id: campaignId };
}

/** Aggregate a daily series into Monday-start weeks. */
export function toWeekly(ts) {
  const weeks = new Map();
  ts.dates.forEach((d, i) => {
    const w = weekStart(d);
    if (!weeks.has(w)) weeks.set(w, { week_start: w, idxs: [] });
    weeks.get(w).idxs.push(i);
  });
  const out = [];
  for (const w of weeks.values()) {
    const row = { week_start: w.week_start, days: w.idxs.length };
    for (const [k, arr] of Object.entries(ts.series)) {
      row[k] = k === 'confirmed_total' || k === 'active_total' ? arr[w.idxs[w.idxs.length - 1]] : w.idxs.reduce((s, i) => s + arr[i], 0);
    }
    out.push(row);
  }
  return out;
}
