// Growth model for slides 1–2: "How high can we aim?" and "Where do we place our bets?"
// Next CampusFest edition, Bengaluru, same ₹3,00,000 cash budget as the 2025 revised plan.
//
// Every input is EVIDENCE (computed from the 2025 attendee dataset through the same analytics
// engine the Growth Center uses) or a labelled ASSUMPTION.
//   node analysis/model.mjs   ->  analysis/model_output.json, analysis/model.md
//
// Structure
//   0. 2025 actual (data)
//   1. Status quo: the 2025 channel mix scaled to the full ₹3.0L budget
//   2. "What we stop": cut broad paid-social prospecting + flat-fee creators (frees ~₹1.2L)
//   3. Five bets spend the freed money; each bet has CONSERVATIVE (base case) and STRETCH parameters
//   Contribution of each bet = standalone increment on top of step 2 (order-independent).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const engine = path.join(here, '..', 'growth-center', 'src');
const { importWorkbook } = await import(path.join(engine, 'importer.js'));
const A = await import(path.join(engine, 'analytics.js'));

const { tables } = importWorkbook(fs.readFileSync(path.join(here, '..', 'growth-center', 'data', 'source', 'attendee_dataset.xlsx')));
const idx = A.buildIndex(tables);
const snap = A.computeSnapshot(idx, '2025-04-20');
const T = snap.totals;

// ------------------------------------------------------------------ EVIDENCE (2025, from data)
const ev = {};
for (const c of snap.campaigns) {
  ev[c.campaign_id] = {
    name: c.campaign_name,
    spend: c.spend,
    leads: c.leads,
    registrations: c.registrations,
    visitors: c.registered_visitors,
    lead_to_reg: c.registrations / c.leads,
    attendance: c.registered_visitors / c.registrations,
    cpl: c.spend / c.leads,
    cpv: c.spend / c.registered_visitors,
    opt_out: c.rates.opt_out_rate,
    impressions: c.impressions,
    impressions_per_lead: c.impressions / c.leads,
  };
}
const E = {
  spend: T.spend,
  leads: T.leads,
  registrations: T.registrations,
  registered_visitors: T.registered_visitors,
  walk_ins: T.walk_in_visitors,
  visitors: T.visitors,
  attendance_rate: T.registered_visitors / T.registrations,
  no_show_rate: 1 - T.registered_visitors / T.registrations,
  cpv: T.spend / T.visitors,
  gate_unresolved_confirmed: 60, // 80 denied/pending admissions, all confirmed registrants; only 20 later admitted
  day1_share: T.visitors_by_day['2025-04-12'] / T.visitors,
  peak_admissions_per_hour: 400, // 18:00–19:00 on 12 Apr 2025
  warm_unregistered_share: (T.abandoned_starts + T.brochure_without_registration) / T.leads,
  referral_k: ev.C05.registrations / (T.registrations - ev.C05.registrations),
};

// ------------------------------------------------------------------ ASSUMPTIONS (labelled)
const ASSUME = {
  budget_cash_inr: 300000, // same approved budget as 2025's revised plan — a constraint, not a stretch
  elasticity: 0.7, // leads ∝ spend^0.7 when a channel is scaled (diminishing returns), all channels
  elasticity_campus_stretch: 0.85, // Bengaluru Urban: 1,106 colleges (AISHE 2021-22, #1 district) — scaling adds NEW colleges, so saturation is slower
  venue_daily_capacity: 3000, // assumed licensed daily footfall for a large campus ground
  walk_ins_2025: 125,
};

// Parameter values: [conservative (base case), stretch]
const P = {
  no_show_reduction: [0.12, 0.27], // show-up engine: proportional cut in each channel's no-show rate
  gate_recovery_share: [0.5, 0.67], // share of the 60 gate-lost confirmed registrants recovered (scaled with volume)
  campus_beta: [0.7, 0.85],
  referral_k: [0.143, 0.2], // conservative = no loop uplift beyond 2025's k (spend scaling only)
  recovery_conversion: [0.15, 0.3], // share of warm-but-unregistered leads recovered
  sponsor_activations: [2, 4], // x 100 leads each, 70% lead->reg (like digital channels)
  walk_ins: [150, 250],
};

const scale = 300000 / E.spend;
const STATUS_QUO = {
  spend: Object.fromEntries(Object.entries(ev).map(([cid, e]) => [cid, Math.round(e.spend * scale)])),
  programmes: {},
  campus_beta: ASSUME.elasticity,
  no_show_reduction: 0,
  gate_recovery_share: 0,
  referral_k: null,
  recovery: 0,
  sponsor_activations: 0,
  walk_ins: ASSUME.walk_ins_2025,
};

const CUT = (p) => ({ ...p, spend: { ...p.spend, C02: 30000, C03: 15000 } });

const BETS = [
  {
    id: 'B1', name: 'Campus Engine (60+ Bengaluru colleges)', short: 'Campus engine',
    concept: 'Scale the two best channels across Bengaluru\'s college base: club/fest-committee partnerships with group bundles (10+ registrations unlock a stage slot or fast lane) and ambassadors paid per VERIFIED attendee, not per sign-up.',
    patch: (p, k) => ({ ...p, spend: { ...p.spend, C01: 50000, C04: 65000 }, campus_beta: P.campus_beta[k] }),
    cash: 50000 + 65000 - STATUS_QUO.spend.C01 - STATUS_QUO.spend.C04, team_weeks: 10, confidence: 0.9,
    evidence: 'College Partnerships + Ambassadors: 87–90% lead→registration, 75–86% attendance, ₹81–108 per visitor; Bengaluru Urban has the most colleges of any district (1,106).',
    kpis: 'Registrations per partner college per week, lead→registration, attendance by college, cost per verified visitor',
  },
  {
    id: 'B2', name: 'Squad Referral Loop', short: 'Squad referrals',
    concept: 'Every registrant gets a personal invite link; a squad of 4 unlocks a fast lane + sponsor-funded food voucher. Rewards pay out on the friend\'s verified check-in.',
    patch: (p, k) => ({ ...p, spend: { ...p.spend, C05: 45000 }, referral_k: P.referral_k[k] }),
    cash: 45000 - STATUS_QUO.spend.C05, team_weeks: 3, confidence: 0.7,
    evidence: 'Student Referrals had the lowest cost per visitor (₹69) and 79% attendance; 2025 k ≈ 0.14 referral registrations per other registration.',
    kpis: 'Share rate, invites per registrant, invite→registration, k-factor, referred attendance',
  },
  {
    id: 'B3', name: 'Show-up Engine', short: 'Show-up engine',
    concept: 'Treat attendance, not registration, as the conversion: WhatsApp reminder cadence (T-7 reconfirm, T-2 QR pass + plan-your-day, T-0 live updates), auto-release of seats from the waitlist, squad check-in, pre-verified QR fast lanes and a gate help desk.',
    patch: (p, k) => ({ ...p, programmes: { ...p.programmes, 'Show-up engine + gate lanes': 40000 }, no_show_reduction: P.no_show_reduction[k], gate_recovery_share: P.gate_recovery_share[k] }),
    cash: 40000, team_weeks: 4, confidence: 0.7,
    evidence: '875 registered no-shows (31%) — the largest leak; 60 confirmed registrants never cleared the gate; current email nurture shows no attendance difference (69.0% vs 68.7%).',
    kpis: 'T-7 reconfirmation rate, QR-pass downloads, cancellation rate, predicted show-up, gate wait time',
  },
  {
    id: 'B4', name: 'Sponsor & Community Amplification + Day-of Walk-ins', short: 'Amplify + walk-ins',
    concept: 'Sponsors push the fest to their own audiences (in-store, app, social) in exchange for activation slots; student communities (dance, music, coding clubs, hostels/PGs) get group codes; street teams at nearby metro exits convert walk-ins with on-spot QR registration.',
    patch: (p, k) => ({ ...p, spend: { ...p.spend, C06: 15000, C07: 25000 }, sponsor_activations: P.sponsor_activations[k], walk_ins: P.walk_ins[k] }),
    cash: 15000 + 25000 - STATUS_QUO.spend.C06 - STATUS_QUO.spend.C07, team_weeks: 4, confidence: 0.5,
    evidence: '2025 had 3 sponsor-linked attendee activations (no measured uplift yet); 125 walk-ins arrived with zero campaign spend; Community Groups attended at 82.5%.',
    kpis: 'Leads per sponsor push (unique codes), community group codes redeemed, walk-in registrations per hour',
  },
  {
    id: 'B5', name: 'Warm-audience Recovery', short: 'Warm recovery',
    concept: 'Re-point paid media from cold prospecting to retargeting warm people (landing-page visitors, abandoned registration starts, brochure-only downloaders) with a one-tap WhatsApp registration; creators move to pay-per-verified-attendee codes.',
    patch: (p, k) => ({ ...p, programmes: { ...p.programmes, 'Recovery retargeting + 1-tap registration': 15000 }, recovery: P.recovery_conversion[k] }),
    cash: 15000, team_weeks: 2, confidence: 0.8,
    evidence: '594 warm leads (275 abandoned starts + 319 brochure-only) never registered; 176 clicked a reminder email but never completed.',
    kpis: 'Recovered registrations, cost per recovered registration, start→complete rate, retargeting CTR',
  },
];

function run(p) {
  const channels = [];
  for (const [cid, s1] of Object.entries(p.spend)) {
    const e = ev[cid];
    const beta = cid === 'C01' || cid === 'C04' ? p.campus_beta : ASSUME.elasticity;
    const L = e.leads * (s1 / e.spend) ** beta;
    channels.push({ cid, name: e.name, spend_2025: e.spend, spend: s1, beta, leads: L, registrations: L * e.lead_to_reg, att_2025: e.attendance });
  }
  const sumRegs = () => channels.reduce((s, c) => s + c.registrations, 0);
  if (p.referral_k) {
    const ref = channels.find((c) => c.cid === 'C05');
    const target = p.referral_k * (sumRegs() - ref.registrations);
    if (target > ref.registrations) {
      ref.loop_extra_regs = target - ref.registrations;
      ref.leads += ref.loop_extra_regs / ev.C05.lead_to_reg;
      ref.registrations = target;
    }
  }
  const leads = channels.reduce((s, c) => s + c.leads, 0);
  const regs = sumRegs();
  const recoveryRegs = leads * E.warm_unregistered_share * p.recovery;
  const sponsorLeads = p.sponsor_activations * 100;
  const sponsorRegs = sponsorLeads * 0.7;
  let regVisitors = 0;
  for (const c of channels) {
    c.attendance = 1 - (1 - c.att_2025) * (1 - p.no_show_reduction);
    c.visitors = c.registrations * c.attendance;
    regVisitors += c.visitors;
  }
  const avgAtt = 1 - E.no_show_rate * (1 - p.no_show_reduction);
  regVisitors += (recoveryRegs + sponsorRegs) * avgAtt;
  const totalRegs = regs + recoveryRegs + sponsorRegs;
  const gate = p.gate_recovery_share * E.gate_unresolved_confirmed * (totalRegs / E.registrations);
  const visitors = regVisitors + gate + p.walk_ins;
  const impressionsNeeded = channels.reduce((s2, c) => s2 + c.leads * ev[c.cid].impressions_per_lead, 0);
  const spend = Object.values(p.spend).reduce((a, b) => a + b, 0) + Object.values(p.programmes).reduce((a, b) => a + b, 0);
  const cap = ASSUME.venue_daily_capacity / E.day1_share;
  return {
    channels: channels.map((c) => ({ cid: c.cid, name: c.name, spend_2025: c.spend_2025, spend: c.spend, beta: c.beta, leads: Math.round(c.leads), registrations: Math.round(c.registrations), loop_extra_regs: c.loop_extra_regs ? Math.round(c.loop_extra_regs) : undefined, attendance: c.attendance, visitors: Math.round(c.visitors), cpv: Math.round(c.spend / c.visitors) })),
    programmes: p.programmes,
    recovery_registrations: Math.round(recoveryRegs),
    sponsor_leads: sponsorLeads,
    sponsor_registrations: Math.round(sponsorRegs),
    gate_recovered: Math.round(gate),
    walk_ins: p.walk_ins,
    attendance_rate: regVisitors / totalRegs,
    totals: {
      spend,
      leads: Math.round(leads + sponsorLeads),
      registrations: Math.round(totalRegs),
      visitors: Math.round(visitors),
      cpv: Math.round(spend / visitors),
      growth_vs_2025: visitors / E.visitors - 1,
      impressions_needed: Math.round(impressionsNeeded),
    },
    capacity: {
      unique_visitor_cap: Math.round(cap),
      utilisation: visitors / cap,
      day1_peak: Math.round(visitors * E.day1_share),
      gate_peak_per_hour: Math.round(E.peak_admissions_per_hour * (visitors / E.visitors)),
    },
  };
}

const statusQuo = run(STATUS_QUO);
const afterCut = run(CUT(STATUS_QUO));

function scenario(k) {
  let p = CUT(STATUS_QUO);
  const steps = [
    { step: '2025 actual (data)', visitors: E.visitors },
    { step: 'Status quo: 2025 mix scaled to ₹3.0L', visitors: statusQuo.totals.visitors, delta: statusQuo.totals.visitors - E.visitors },
    { step: 'Stop broad paid prospecting + flat-fee creators (frees ₹1.21L)', visitors: afterCut.totals.visitors, delta: afterCut.totals.visitors - statusQuo.totals.visitors },
  ];
  let prev = afterCut.totals.visitors;
  for (const b of BETS) {
    p = b.patch(p, k);
    const r = run(p);
    steps.push({ step: `${b.id} ${b.name}`, visitors: r.totals.visitors, delta: r.totals.visitors - prev });
    prev = r.totals.visitors;
  }
  return { params: p, result: run(p), waterfall: steps };
}
const base = scenario(0);
const stretch = scenario(1);

// Leave-one-out: visitors lost if this bet is dropped from the full plan (its cash left unspent).
// Order-independent and fair to multiplicative bets (the show-up engine lifts every channel).
const bets = BETS.map((b) => {
  const full = (k) => (k === 0 ? base.result : stretch.result).totals.visitors;
  const without = (k) => run(BETS.reduce((p, x) => (x.id === b.id ? p : x.patch(p, k)), CUT(STATUS_QUO))).totals.visitors;
  const incBase = full(0) - without(0);
  const incStretch = full(1) - without(1);
  return {
    id: b.id, name: b.name, short: b.short, concept: b.concept, evidence: b.evidence, kpis: b.kpis,
    incremental_visitors_base: incBase,
    incremental_visitors_stretch: incStretch,
    cash_inr: Math.round(b.cash),
    team_weeks: b.team_weeks,
    confidence: b.confidence,
    visitors_per_10k: Math.round((incStretch / (b.cash / 10000)) * 10) / 10,
    expected_value: Math.round(((incBase + incStretch) / 2) * b.confidence),
    ev_per_team_week: Math.round((((incBase + incStretch) / 2) * b.confidence) / b.team_weeks),
  };
});
const ranked = [...bets].sort((a, b) => b.expected_value - a.expected_value);

const out = {
  generated_at: new Date().toISOString(),
  evidence_2025: { totals: E, channels: ev },
  assumptions: ASSUME,
  parameters_conservative_vs_stretch: P,
  status_quo: statusQuo,
  after_cut: afterCut,
  base: { ...base.result, waterfall: base.waterfall },
  stretch: { ...stretch.result, waterfall: stretch.waterfall },
  bets,
  ranking: ranked.map((b) => b.id),
};
fs.writeFileSync(path.join(here, 'model_output.json'), JSON.stringify(out, null, 2));

// ------------------------------------------------------------------ Markdown report
const fmt = (n) => Math.round(n).toLocaleString('en-IN');
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const sign = (n) => `${n >= 0 ? '+' : '−'}${fmt(Math.abs(n))}`;
let md = `# Growth model output\n\nGenerated by \`analysis/model.mjs\` (reads the dataset through the Growth Center analytics engine). Edit assumptions in the script and re-run.\n\n`;
md += `## 2025 evidence by channel\n\n| Channel | Spend | Leads | Lead→Reg | Regs | Attendance | Reg. visitors | Cost / visitor | Opt-out |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|\n`;
for (const e of Object.values(ev)) md += `| ${e.name} | ₹${fmt(e.spend)} | ${fmt(e.leads)} | ${pct(e.lead_to_reg)} | ${fmt(e.registrations)} | ${pct(e.attendance)} | ${fmt(e.visitors)} | ₹${fmt(e.cpv)} | ${pct(e.opt_out)} |\n`;
md += `| **Total** | **₹${fmt(E.spend)}** | **${fmt(E.leads)}** | **${pct(E.registrations / E.leads)}** | **${fmt(E.registrations)}** | **${pct(E.attendance_rate)}** | **${fmt(E.registered_visitors)}** + ${E.walk_ins} walk-ins = **${fmt(E.visitors)}** | **₹${fmt(E.cpv)}** | |\n\n`;
md += `## Scenarios\n\n| Scenario | Spend | Leads | Registrations | Attendance | Verified visitors | vs 2025 | Cost / visitor | Capacity used |\n|---|---:|---:|---:|---:|---:|---:|---:|---:|\n`;
for (const [label, r] of [['Status quo (2025 mix at ₹3.0L)', statusQuo], ['**Base case — commit**', base.result], ['**Stretch — aim**', stretch.result]]) {
  md += `| ${label} | ₹${fmt(r.totals.spend)} | ${fmt(r.totals.leads)} | ${fmt(r.totals.registrations)} | ${pct(r.attendance_rate)} | **${fmt(r.totals.visitors)}** | ${sign(r.totals.growth_vs_2025 * 100)}% | ₹${fmt(r.totals.cpv)} | ${pct(r.capacity.utilisation)} |\n`;
}
md += `\nReach check: the stretch plan needs ≈${fmt(stretch.result.totals.impressions_needed)} impressions (2025 actual: ${fmt(T.impressions)}) — growth comes from conversion and attendance, not more reach.\n\nCapacity: ≈${fmt(stretch.result.capacity.unique_visitor_cap)} unique visitors (3,000/day ÷ ${pct(E.day1_share)} of visitors attending day 1). Stretch day-1 ≈ ${fmt(stretch.result.capacity.day1_peak)}; gate peak ≈ ${fmt(stretch.result.capacity.gate_peak_per_hour)} admissions/hour vs 400 in 2025 → double scanner lanes.\n\n`;
for (const [label, s] of [['Base case', base], ['Stretch', stretch]]) {
  md += `### ${label} — channel plan\n\n| Channel | Spend 2025 → plan | β | Leads | Regs | Attendance | Visitors | Cost / visitor |\n|---|---:|---:|---:|---:|---:|---:|---:|\n`;
  for (const c of s.result.channels) md += `| ${c.name} | ₹${fmt(c.spend_2025)} → ₹${fmt(c.spend)} | ${c.beta} | ${fmt(c.leads)} | ${fmt(c.registrations)}${c.loop_extra_regs ? ` (+${c.loop_extra_regs} loop)` : ''} | ${pct(c.attendance)} | ${fmt(c.visitors)} | ₹${fmt(c.cpv)} |\n`;
  md += `\nProgrammes: ${Object.entries(s.result.programmes).map(([k, v]) => `${k} ₹${fmt(v)}`).join(' · ')} · Recovery regs ${s.result.recovery_registrations} · Sponsor ${s.result.sponsor_leads} leads → ${s.result.sponsor_registrations} regs · Gate +${s.result.gate_recovered} · Walk-ins ${s.result.walk_ins}\n\n`;
  md += `| Waterfall step | Visitors | Δ |\n|---|---:|---:|\n`;
  for (const w of s.waterfall) md += `| ${w.step} | ${fmt(w.visitors)} | ${w.delta !== undefined ? sign(w.delta) : ''} |\n`;
  md += '\n';
}
md += `## Bet scoring (prioritization framework)\n\n1. **Impact** — leave-one-out: visitors lost if the bet is dropped from the full plan (order-independent; fair to the multiplicative show-up engine), in base and stretch.\n2. **Expected value (rank)** = average(base, stretch increment) × confidence. Confidence: 0.9 = channel proven in 2025 data; 0.7 = channel proven, mechanic new; 0.5 = no direct evidence yet.\n3. **Efficiency gate** = expected value ÷ team-weeks ≥ 20 (cash is fixed at ₹3.0L and fully allocated, so the 4-person team's time is the binding constraint: ~48 team-weeks, ~23 committed to bets).\n4. **Sequencing** by lead time and dependency (not by rank).\n\n| Rank | Bet | Δ visitors base / stretch | Cash | Team-weeks | Confidence | Expected value | EV per team-week |\n|---|---|---:|---:|---:|---:|---:|---:|\n`;
ranked.forEach((b, i) => { md += `| ${i + 1} | ${b.id} ${b.name} | +${fmt(b.incremental_visitors_base)} / +${fmt(b.incremental_visitors_stretch)} | ₹${fmt(b.cash_inr)} | ${b.team_weeks} | ${b.confidence} | ${b.expected_value} | ${b.ev_per_team_week} |\n`; });
fs.writeFileSync(path.join(here, 'model.md'), md);
console.log(md);
