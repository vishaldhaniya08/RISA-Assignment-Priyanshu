// Analytics correctness: headline numbers, de-duplication, as-of (no future leakage), changed data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshService } from './helpers.js';

const { store, service } = freshService();

test('import de-duplicates exact repeated IDs', () => {
  const rep = Object.fromEntries(store.getMeta('import_report').map((r) => [r.table, r]));
  assert.equal(rep.campaign_daily.exact_duplicates, 2);
  assert.equal(rep.registration_history.exact_duplicates, 4);
  assert.equal(rep.checkins.exact_duplicates, 20);
  assert.equal(rep.checkins.output_rows, 3370);
  for (const r of Object.values(rep)) assert.equal(r.conflicting_duplicates.length, 0);
});

test('final snapshot matches the verified headline numbers', () => {
  const s = service.snapshot('2025-04-20');
  assert.equal(s.totals.identified_external, 3625);
  assert.equal(s.totals.leads, 3500);
  assert.equal(s.totals.registrations, 2800, 'external people only');
  assert.equal(s.totals.internal_registrations_excluded, 40);
  assert.equal(s.totals.visitors, 2050);
  assert.equal(s.totals.registered_visitors, 1925);
  assert.equal(s.totals.walk_in_visitors, 125);
  assert.equal(s.totals.spend, 274000);
  assert.deepEqual(s.totals.status, { interested: 29, confirmed: 2500, waitlisted: 88, cancelled: 183, unknown: 0 });
  assert.equal(s.target.target_version, 'Attendee revised plan');
  assert.equal(s.vs_target.visitors.goal, 2200);
});

test('per-campaign attribution sums to the totals', () => {
  const s = service.snapshot('2025-04-20');
  const sum = (k) => s.campaigns.reduce((t, c) => t + c[k], 0);
  assert.equal(sum('registrations'), s.totals.registrations);
  assert.equal(sum('spend'), s.totals.spend);
  assert.equal(sum('registered_visitors'), s.totals.registered_visitors);
  const paid = s.campaigns.find((c) => c.campaign_id === 'C02');
  assert.equal(paid.spend, 93000);
  assert.equal(paid.registered_visitors, 340);
});

test('as-of snapshots never include later outcomes', () => {
  const mid = service.snapshot('2025-03-15');
  assert.equal(mid.phase.name, 'campaign');
  assert.equal(mid.totals.visitors, 0, 'no check-ins before the event');
  assert.equal(mid.target.target_version, 'Attendee revised plan', 'revised plan takes effect 15 Mar 09:00');
  const before = service.snapshot('2025-03-14');
  assert.equal(before.target.target_version, 'Attendee launch plan');
  const idx = service.index();
  const cutoff = Date.parse('2025-03-15T23:59:59.999+05:30');
  const expected = new Set(idx.regs.filter((r) => r._type === 'external' && r._t <= cutoff).map((r) => r.person_id)).size;
  assert.equal(mid.totals.registrations, expected);
  assert.ok(mid.totals.registrations < 2800);
  // status as-of uses the latest version at the cutoff, not the final status
  const final = service.snapshot('2025-04-20');
  assert.notDeepEqual(mid.totals.status, final.totals.status);
});

test('spend respects activity_date, including post-event credits', () => {
  assert.equal(service.snapshot('2025-04-13').totals.spend, 276500, 'before the two ledger credits');
  assert.equal(service.snapshot('2025-04-20').totals.spend, 274000);
});

test('changed data immediately changes analytics (and is audited)', () => {
  const v0 = service.snapshot('2025-04-20');
  // a no-show registrant gets a verified admission
  const idx = service.index();
  const visitors = new Set(idx.checkins.filter((c) => c.result === 'admitted' && c.verification === 'verified').map((c) => c.person_id));
  const noShow = idx.regs.find((r) => r._type === 'external' && !visitors.has(r.person_id));
  store.insert('checkins', { person_name: 'Test', campaign_name: noShow.campaign_name, owner_name: noShow.owner_name, occurred_at: '2025-04-12T12:00:00+05:30', result: 'admitted', verification: 'verified', source: 'manual', event_id: 'CHK-TEST-1', person_id: noShow.person_id, registration_id: noShow.registration_id, campaign_id: noShow.campaign_id, owner_id: noShow.owner_id });
  const v1 = service.snapshot('2025-04-20');
  assert.equal(v1.totals.visitors, v0.totals.visitors + 1);
  // spend edit changes cost metrics
  store.update('campaign_daily', 'AD-C02-0201', { marketing_spend_inr: 19600 });
  const v2 = service.snapshot('2025-04-20');
  assert.equal(v2.totals.spend, v0.totals.spend + 10000);
  assert.ok(v2.campaigns.find((c) => c.campaign_id === 'C02').costs.cost_per_registration > v0.campaigns.find((c) => c.campaign_id === 'C02').costs.cost_per_registration);
  assert.equal(store.audit({ limit: 1 })[0].action, 'update');
  // validation rejects bad data
  assert.throws(() => store.update('campaign_daily', 'AD-C02-0201', { marketing_spend_inr: 'lots' }), /must be a number/);
  // reset restores the original
  store.resetToOriginal('test');
  assert.equal(service.snapshot('2025-04-20').totals.visitors, 2050);
});

test('decision rules: final-date verdicts', () => {
  const rec = service.recommendations('2025-04-20');
  const d = Object.fromEntries(rec.campaigns.map((c) => [c.campaign_id, c.decision]));
  assert.equal(d.C02, 'STOP');
  assert.equal(d.C03, 'STOP');
  assert.equal(d.C04, 'SCALE');
  assert.equal(d.C05, 'SCALE');
});

test('bottlenecks do not treat attendance as a leak before the event', () => {
  const pre = service.bottlenecks('2025-03-20');
  assert.ok(!pre.stage_leaks.some((s) => /Attended/.test(s.to)));
  const post = service.bottlenecks('2025-04-20');
  assert.equal(post.biggest_stage_leak.lost, 575);
});
