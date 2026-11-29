// App-level seed data (NOT part of the source dataset): team roles, campaign operating fields,
// the five strategic bets as trackable initiatives, starter tasks, and decision settings.
// Task evidence strings are computed from the dataset at the task's planning date, so every
// number shown is real and as-of-correct.

import { buildIndex, computeSnapshot, DEFAULT_SETTINGS } from './analytics.js';
import { msToIsoIST } from './time.js';

const ROLES = {
  T03: 'Campus & partnerships lead',
  T04: 'Performance marketing lead',
  T05: 'Creators & community lead',
  T06: 'Referrals & on-ground ops lead',
};

// Seeded planning assumption: the 2025 spend mix scaled to the revised ₹3,00,000 budget.
const BUDGET_ALLOCATION = { C01: 46000, C02: 102000, C03: 65000, C04: 34000, C05: 21000, C06: 15000, C07: 17000 };

export function seedAppData(tables) {
  const owners = new Map();
  for (const t of ['campaigns', 'people', 'campaign_daily']) {
    for (const r of tables[t] || []) if (r.owner_id && !owners.has(r.owner_id)) owners.set(r.owner_id, r.owner_name);
  }
  const team = [...owners.entries()].sort().map(([owner_id, owner_name]) => ({ owner_id, owner_name, role: ROLES[owner_id] || 'Growth team member' }));

  const campaigns = tables.campaigns.map((c) => ({ ...c, status: 'active', budget_allocation_inr: BUDGET_ALLOCATION[c.campaign_id] ?? null, notes: null }));
  tables.campaigns = campaigns;

  const idx = buildIndex(tables);
  const at = (d) => computeSnapshot(idx, d);
  const s15 = at('2025-03-15');
  const s31 = at('2025-03-31');
  const s05 = at('2025-04-05');
  const camp = (s, id) => s.campaigns.find((c) => c.campaign_id === id);
  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const inr = (x) => `₹${Math.round(x).toLocaleString('en-IN')}`;
  const created = (d) => `${d}T10:00:00+05:30`;

  const initiatives = [
    { initiative_id: 'BET-0001', rank: 1, name: 'Campus Engine — 60+ colleges, club bundles, ambassadors paid per verified attendee', hypothesis: 'If we scale college partnerships and ambassadors (our highest-converting channels) across more colleges, registrations grow without raising cost per registration, because each new college is a fresh, high-intent audience.', campaign_ids: 'C01,C04', kpi_metric: 'cost_per_registration', scale_threshold: 80, stop_threshold: 120, budget_inr: 115000, expected_visitors: 391, owner_id: 'T03', status: 'scaling', notes: null },
    { initiative_id: 'BET-0002', rank: 2, name: 'Squad Referral Loop — invite links, squad-of-4 perks, reward on friend check-in', hypothesis: 'If every registrant gets a personal invite link and a squad reward that pays on the friend\'s verified check-in, the referral k-factor rises from ~0.14 to 0.20.', campaign_ids: 'C05', kpi_metric: 'referral_k', scale_threshold: 0.18, stop_threshold: 0.08, budget_inr: 45000, expected_visitors: 242, owner_id: 'T06', status: 'testing', notes: null },
    { initiative_id: 'BET-0003', rank: 3, name: 'Show-up Engine — WhatsApp T-7/T-2/T-0, reconfirm + waitlist release, QR fast lanes', hypothesis: 'If registrants reconfirm at T-7 and receive a QR pass + plan-your-day at T-2, confirmation and show-up rise because intent is refreshed and friction at the gate falls.', campaign_ids: '', kpi_metric: 'confirmation_rate', scale_threshold: 0.92, stop_threshold: 0.8, budget_inr: 40000, expected_visitors: 289, owner_id: 'T06', status: 'testing', notes: 'Leading indicator pre-event = confirmation rate; outcome = attendance_rate after the event.' },
    { initiative_id: 'BET-0004', rank: 4, name: 'Sponsor & Community Amplification + Day-of Walk-ins', hypothesis: 'If sponsors and student communities distribute unique codes, we add low-cost leads we could not buy; street teams at metro exits convert walk-ins.', campaign_ids: 'C07', kpi_metric: 'cost_per_lead', scale_threshold: 60, stop_threshold: 100, budget_inr: 40000, expected_visitors: 398, owner_id: 'T05', status: 'proposed', notes: 'Low confidence (0.5): count only code-tracked results.' },
    { initiative_id: 'BET-0005', rank: 5, name: 'Warm-audience Recovery — retarget abandoned starts, 1-tap WhatsApp completion', hypothesis: 'If people who started registration (or downloaded the brochure) get a retargeted, one-tap completion path, start→registration rises above 93%.', campaign_ids: '', kpi_metric: 'start_to_registration', scale_threshold: 0.93, stop_threshold: 0.85, budget_inr: 15000, expected_visitors: 146, owner_id: 'T04', status: 'testing', notes: null },
  ];

  const paid15 = camp(s15, 'C02');
  const cr15 = camp(s15, 'C03');
  const col15 = camp(s15, 'C04');
  const ref15 = camp(s15, 'C05');
  const tasks = [
    { task_id: 'TASK-0001', title: 'Cut broad Paid Social prospecting to retargeting-only', description: 'Pause cold interest audiences; keep landing-page visitors and form starters. Move freed budget to College Partnerships and Referrals.', campaign_id: 'C02', initiative_id: null, owner_id: 'T04', due_date: '2025-03-21', status: 'done', priority: 'P1', source: 'rule', evidence: `As of 15 Mar: Paid Social cost/registration ${inr(paid15.costs.cost_per_registration)} vs blended ${inr(s15.totals.costs.cost_per_registration)}; opt-out ${pct(paid15.rates.opt_out_rate)} of leads.`, created_at: created('2025-03-15'), updated_at: created('2025-03-20') },
    { task_id: 'TASK-0002', title: 'Sign 10 more partner colleges for group registrations', description: 'Target fest committees and clubs; offer a stage slot for clubs that register 10+ members.', campaign_id: 'C04', initiative_id: 'BET-0001', owner_id: 'T03', due_date: '2025-03-28', status: 'in_progress', priority: 'P1', source: 'manual', evidence: `As of 15 Mar: College Partnerships lead→registration ${pct(col15.rates.lead_to_registration)} (blended ${pct(s15.totals.rates.lead_to_registration)}), cost/registration ${inr(col15.costs.cost_per_registration)}.`, created_at: created('2025-03-15'), updated_at: created('2025-03-18') },
    { task_id: 'TASK-0003', title: 'Launch WhatsApp T-7 reconfirmation + T-2 QR pass to all confirmed registrants', description: 'Two-way reconfirm (coming / can\'t come). Release "can\'t come" seats to the waitlist automatically.', campaign_id: null, initiative_id: 'BET-0003', owner_id: 'T06', due_date: '2025-04-05', status: 'todo', priority: 'P1', source: 'manual', evidence: `As of 31 Mar: ${s31.totals.status.confirmed.toLocaleString('en-IN')} confirmed, ${s31.totals.status.waitlisted} waitlisted, ${s31.totals.status.interested} still unconfirmed.`, created_at: created('2025-03-31'), updated_at: created('2025-03-31') },
    { task_id: 'TASK-0004', title: 'Add squad invite link to the registration confirmation page', description: 'Personal link per registrant; squad of 4 unlocks fast-lane entry.', campaign_id: 'C05', initiative_id: 'BET-0002', owner_id: 'T06', due_date: '2025-03-25', status: 'in_progress', priority: 'P2', source: 'manual', evidence: `As of 15 Mar: Student Referrals cost/registration ${inr(ref15.costs.cost_per_registration)} — lowest of all campaigns.`, created_at: created('2025-03-15'), updated_at: created('2025-03-19') },
    { task_id: 'TASK-0005', title: 'Retarget people who started registration but did not finish', description: 'Custom audience from form starters; WhatsApp one-tap completion link.', campaign_id: 'C02', initiative_id: 'BET-0005', owner_id: 'T04', due_date: '2025-03-24', status: 'todo', priority: 'P2', source: 'rule', evidence: `As of 15 Mar: ${s15.totals.abandoned_starts} identified people started registration without completing it.`, created_at: created('2025-03-15'), updated_at: created('2025-03-15') },
    { task_id: 'TASK-0006', title: 'Renegotiate creator deals to pay-per-verified-attendee codes', description: 'Unique codes per creator; flat fees only for creators above the median code conversion.', campaign_id: 'C03', initiative_id: null, owner_id: 'T05', due_date: '2025-03-20', status: 'blocked', priority: 'P2', source: 'rule', evidence: `As of 15 Mar: Creator Partners cost/registration ${inr(cr15.costs.cost_per_registration)} vs blended ${inr(s15.totals.costs.cost_per_registration)}.`, created_at: created('2025-03-15'), updated_at: created('2025-03-17') },
    { task_id: 'TASK-0007', title: 'Issue group codes to 15 student clubs', description: 'Dance, music, coding and hostel communities; track redemptions per code.', campaign_id: 'C07', initiative_id: 'BET-0004', owner_id: 'T05', due_date: '2025-04-02', status: 'todo', priority: 'P3', source: 'manual', evidence: null, created_at: created('2025-03-20'), updated_at: created('2025-03-20') },
    { task_id: 'TASK-0008', title: 'Gate plan: double scanner lanes + help desk for denied/pending scans', description: 'Pre-verified QR fast lane; staggered entry windows for the evening peak.', campaign_id: null, initiative_id: 'BET-0003', owner_id: 'T06', due_date: '2025-04-10', status: 'todo', priority: 'P1', source: 'manual', evidence: `As of 5 Apr: ${s05.totals.status.confirmed.toLocaleString('en-IN')} confirmed registrants expected across two days.`, created_at: created('2025-04-05'), updated_at: created('2025-04-05') },
  ];

  return {
    tables: { team, campaigns, initiatives, tasks },
    settings: { ...DEFAULT_SETTINGS, seeded: msToIsoIST(Date.now()) },
  };
}
