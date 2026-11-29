// AI analyst plumbing, tested without a real model: every tool runs against live data, the agent loop
// executes tool calls, persists the conversation, creates proposals that change nothing until confirmed,
// and tells the model about confirmations on the next turn.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshService } from './helpers.js';
import { executeTool, TOOL_DEFS } from '../src/copilot/tools.js';
import { Copilot } from '../src/copilot/agent.js';
import { mockScript } from '../src/copilot/providers.js';
import { evaluate } from '../src/calc.js';

const { store, service } = freshService();
const ctx = { service, defaultAsOf: '2025-04-20', onAction: () => 'A-test' };

test('every tool has a schema and runs with minimal input', async () => {
  const minimal = {
    get_timeseries: { metrics: ['registrations'], granularity: 'week' },
    simulate_budget_shift: { from_campaign_id: 'C02', to_campaign_id: 'C04', amount_inr: 20000 },
    query_data: { table: 'registrations', metrics: [{ agg: 'count' }] },
    calculate: { expression: '2050 / 2200 * 100' },
    propose_actions: { actions: [{ type: 'create_task', title: 'Test', owner_id: 'T03', due_date: '2025-04-01' }] },
  };
  for (const t of TOOL_DEFS) {
    assert.equal(t.input_schema.type, 'object', t.name);
    const out = await executeTool(t.name, minimal[t.name] || {}, ctx);
    assert.ok(out && typeof out === 'object', `${t.name} returned an object`);
  }
});

test('query_data answers unfamiliar questions with as-of filtering', async () => {
  const byStatus = await executeTool('query_data', { table: 'registrations', as_of: '2025-04-20', filters: [{ field: 'person_type', op: 'eq', value: 'external' }], group_by: ['status_as_of'], metrics: [{ agg: 'count' }] }, ctx);
  const m = Object.fromEntries(byStatus.results.map((r) => [r.status_as_of, r.count]));
  assert.deepEqual(m, { confirmed: 2500, cancelled: 183, waitlisted: 88, interested: 29 });
  const optedRegistered = await executeTool('query_data', { table: 'people', filters: [{ field: 'person_type', op: 'eq', value: 'external' }, { field: 'is_visitor', op: 'eq', value: true }, { field: 'first_touch_source', op: 'eq', value: 'walk_in' }], metrics: [{ agg: 'count' }] }, ctx);
  assert.equal(optedRegistered.results[0].count, 125);
  const peakHour = await executeTool('query_data', { table: 'checkins', filters: [{ field: 'result', op: 'eq', value: 'admitted' }, { field: 'occurred_date', op: 'eq', value: '2025-04-12' }], group_by: ['occurred_hour'], metrics: [{ agg: 'count' }], sort: { by: 'count', dir: 'desc' }, limit: 1 }, ctx);
  assert.equal(peakHour.results[0].occurred_hour, 18);
  assert.equal(peakHour.results[0].count, 400);
  const inList = await executeTool('query_data', { table: 'campaigns', filters: [{ field: 'campaign_id', op: 'in', value: 'C01, C04' }] }, ctx);
  assert.equal(inList.total_matching_rows, 2);
  await assert.rejects(() => executeTool('query_data', { table: 'people', filters: [{ field: 'gender', op: 'eq', value: 'f' }] }, ctx), /Unknown field "gender"/);
});

test('data dictionary lists known gaps for honest refusals', async () => {
  const d = await executeTool('get_data_dictionary', { topic: 'gaps' }, ctx);
  assert.ok(d.known_gaps.some((g) => /gender/.test(g)));
  assert.ok(d.known_gaps.some((g) => /revenue/i.test(g)));
});

test('calculator is exact and safe', () => {
  assert.equal(evaluate('round(274000 / 2050, 2)'), 133.66);
  assert.equal(evaluate('pct(1925, 2800)'), 68.75);
  assert.equal(evaluate('max(1, 234)'), 234);
  assert.throws(() => evaluate('process.exit()'), /Unknown function|Unexpected/);
  assert.throws(() => evaluate('1/0'), /Division by zero/);
});

test('propose_actions validates ids and never writes', async () => {
  const before = store.all('tasks').length;
  await assert.rejects(() => executeTool('propose_actions', { actions: [{ type: 'create_task', title: 'x', owner_id: 'NOPE' }] }, ctx), /valid owner_id/);
  await assert.rejects(() => executeTool('propose_actions', { actions: [{ type: 'update_campaign', campaign_id: 'C99', status: 'paused' }] }, ctx), /Unknown campaign_id/);
  const ok = await executeTool('propose_actions', { actions: [{ type: 'update_campaign', campaign_id: 'C02', status: 'paused' }] }, ctx);
  assert.equal(ok.status, 'AWAITING_USER_CONFIRMATION');
  assert.equal(store.all('tasks').length, before);
  assert.equal(store.get('campaigns', 'C02').status, 'active');
});

test('agent loop: tools → answer → proposal → confirm → next turn sees the confirmation', async () => {
  const copilot = new Copilot({ service, store, env: { LLM_PROVIDER: 'mock' } });
  const events = [];
  let seenNotes = null;
  mockScript.queue = [
    { tool: 'get_recommendations', input: {} },
    { tool: 'calculate', input: { expression: '93000 / 340', label: 'Paid Social cost per visitor' } },
    { tool: 'propose_actions', input: { rationale: 'Paid Social is STOP', actions: [{ type: 'create_task', title: 'Pause broad Paid Social', owner_id: 'T04', due_date: '2025-04-22', priority: 'P1', campaign_id: 'C02', evidence: 'Opt-out 12.2%' }] } },
    { text: 'Paid Social should stop broad prospecting. I proposed a task for Arjun — please confirm.' },
  ];
  const r1 = await copilot.chat({ text: 'What should we stop?', asOf: '2025-04-20', onEvent: (t, d) => events.push([t, d]) });
  assert.ok(!r1.error, r1.error);
  assert.deepEqual(r1.tools.map((t) => t.name), ['get_recommendations', 'calculate', 'propose_actions']);
  assert.ok(r1.tools.every((t) => t.ok));
  assert.match(r1.tools[1].summary, /273\.5/);
  assert.equal(r1.proposals.length, 1);
  assert.ok(events.some(([t]) => t === 'proposal'));
  const before = store.all('tasks').length;
  const decided = copilot.decide(r1.proposals[0].proposal_id, 'confirm');
  assert.equal(decided.status, 'confirmed');
  assert.equal(store.all('tasks').length, before + 1);
  const created = store.all('tasks').find((t) => t.title === 'Pause broad Paid Social');
  assert.equal(created.source, 'copilot');
  assert.equal(store.audit({ limit: 1 })[0].actor, 'copilot');
  assert.throws(() => copilot.decide(r1.proposals[0].proposal_id, 'confirm'), /already confirmed/);

  // follow-up turn: the model receives the confirmation note and the earlier history
  mockScript.queue = [(history) => { seenNotes = JSON.stringify(history); return { text: 'Noted — the task exists now.' }; }];
  const r2 = await copilot.chat({ sessionId: r1.session_id, text: 'Did that go through?', asOf: '2025-04-20' });
  assert.match(seenNotes, /User CONFIRMED proposal/);
  assert.match(seenNotes, /What should we stop\?/);
  assert.equal(r2.text, 'Noted — the task exists now.');
  const msgs = store.messages(r1.session_id);
  assert.deepEqual(msgs.map((m) => m.role), ['user', 'assistant', 'note', 'user', 'assistant']);
});

test('agent loop reports tool errors back to the model instead of crashing', async () => {
  const copilot = new Copilot({ service, store, env: { LLM_PROVIDER: 'mock' } });
  mockScript.queue = [{ tool: 'get_campaign_metrics', input: { campaign_ids: ['C42'] } }, { text: 'There is no campaign C42.' }];
  const r = await copilot.chat({ text: 'How is C42 doing?', asOf: '2025-04-20' });
  assert.equal(r.tools[0].ok, false);
  assert.match(r.tools[0].summary, /Unknown campaign id/);
  assert.equal(r.text, 'There is no campaign C42.');
});

test('unconfigured provider fails with a clear setup message', async () => {
  const copilot = new Copilot({ service, store, env: {} });
  assert.equal(copilot.status().configured, false);
  await assert.rejects(() => copilot.chat({ text: 'hi', asOf: '2025-04-20' }), /ANTHROPIC_API_KEY|GEMINI_API_KEY/);
});
