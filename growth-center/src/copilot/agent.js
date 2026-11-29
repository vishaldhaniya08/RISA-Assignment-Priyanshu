// Agent loop for the embedded Growth Analyst: provider-agnostic tool-calling loop with
// persistence (native history replayed append-only), streamed events for the UI, and
// confirm-before-act proposals.

import { SYSTEM_PROMPT, buildUserMessage } from './prompt.js';
import { TOOL_DEFS, executeTool, summarizeToolResult, applyAction } from './tools.js';
import { providerConfig, createProvider } from './providers.js';

const MAX_STEPS = 10;

export class Copilot {
  constructor({ service, store, env = process.env }) {
    this.service = service;
    this.store = store;
    this.env = env;
    this.cfg = providerConfig(env);
    this.provider = null;
  }

  status() {
    return { configured: Boolean(this.cfg.provider), provider: this.cfg.provider, model: this.cfg.model || null, reason: this.cfg.reason || null };
  }

  async getProvider() {
    if (!this.cfg.provider) throw new Error(this.cfg.reason);
    if (!this.provider) this.provider = await createProvider(this.cfg, this.env);
    return this.provider;
  }

  /** Run one user turn. onEvent(type, data) streams progress to the client. */
  async chat({ sessionId, text, asOf, onEvent = () => {} }) {
    const store = this.store;
    const provider = await this.getProvider();
    let session = sessionId ? store.getSession(sessionId) : null;
    if (!session) session = store.createSession(text.slice(0, 60));
    onEvent('session', { session_id: session.id, title: session.title });
    const dashboardAsOf = this.service.asOf(asOf);

    const native = session.native && session.native.provider === provider.name ? session.native : { provider: provider.name, history: [], notes: session.native?.notes || [] };
    if (session.native && session.native.provider !== provider.name && session.native.history?.length) {
      // Provider changed mid-session: carry a plain-text recap instead of foreign native blocks.
      native.history = [];
      native.notes.push('The conversation continued from a different AI provider; earlier tool results are not available — re-query anything you need.');
    }
    const notes = native.notes || [];
    const userNative = provider.userMessage(buildUserMessage(text, { asOf: dashboardAsOf, coverage: this.service.coverage(), notes }));
    const history = [...native.history, userNative];
    store.addMessage(session.id, 'user', { text, as_of: dashboardAsOf });

    const trace = [];
    const proposals = [];
    let finalText = '';
    let stopReason = null;
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const r = await provider.step({ system: SYSTEM_PROMPT, tools: TOOL_DEFS, history });
        stopReason = r.stopReason;
        if (r.assistantMessage) history.push(r.assistantMessage);
        if (r.text) { finalText += (finalText ? '\n\n' : '') + r.text; onEvent('text', { text: r.text }); }
        if (!r.toolCalls.length) break;
        const results = [];
        for (const call of r.toolCalls) {
          onEvent('tool_call', { id: call.id, name: call.name, input: call.input });
          let output; let isError = false;
          try {
            output = await executeTool(call.name, call.input, {
              service: this.service,
              defaultAsOf: dashboardAsOf,
              onAction: (action) => {
                const id = store.addPendingAction(session.id, action);
                const card = { ...action, proposal_id: id, status: 'pending' };
                proposals.push(card);
                onEvent('proposal', card);
                return id;
              },
            });
          } catch (e) {
            isError = true;
            output = { error: e.message };
          }
          const summary = isError ? `Error: ${output.error}` : summarizeToolResult(call.name, output);
          trace.push({ name: call.name, input: call.input, ok: !isError, summary });
          onEvent('tool_result', { id: call.id, name: call.name, ok: !isError, summary });
          results.push({ id: call.id, providerId: call.providerId, name: call.name, output, isError });
        }
        history.push(provider.toolResultsMessage(results));
        if (step === MAX_STEPS - 1) {
          finalText += (finalText ? '\n\n' : '') + '_I stopped after the maximum number of analysis steps. Ask a narrower follow-up to continue._';
        }
      }
    } catch (e) {
      const msg = e.message || String(e);
      store.addMessage(session.id, 'assistant', { text: '', error: msg, tools: trace, proposals: proposals.map((p) => p.id) });
      onEvent('error', { message: msg });
      return { session_id: session.id, error: msg };
    }

    // If the loop ended on tool results (step cap), close with a valid assistant turn for providers that need alternation.
    store.saveSessionNative(session.id, provider.name, { provider: provider.name, history, notes: [] }, session.title === 'New conversation' ? text.slice(0, 60) : null);
    const msgId = store.addMessage(session.id, 'assistant', { text: finalText, tools: trace, proposals: proposals.map((p) => p.id), stop_reason: stopReason, provider: provider.name, model: provider.model });
    onEvent('done', { message_id: msgId, session_id: session.id });
    return { session_id: session.id, text: finalText, tools: trace, proposals };
  }

  /** Confirm or reject a proposed action. The outcome is queued as a note for the AI's next turn. */
  decide(actionId, decision, actor = 'user') {
    const pa = this.store.getPendingAction(actionId);
    if (!pa) { const e = new Error('Proposal not found'); e.status = 404; throw e; }
    if (pa.status !== 'pending') { const e = new Error(`Proposal already ${pa.status}`); e.status = 409; throw e; }
    let result; let status;
    if (decision === 'confirm') {
      result = applyAction(this.service, pa.action);
      status = 'confirmed';
    } else {
      result = { rejected: true };
      status = 'rejected';
    }
    this.store.decidePendingAction(actionId, status, result);
    const label = pa.action.type === 'create_task' ? `create task "${pa.action.payload.title}"` : `${pa.action.type} ${pa.action.id}`;
    const note = status === 'confirmed' ? `User CONFIRMED proposal ${actionId} (${label}) → ${JSON.stringify(result)}` : `User REJECTED proposal ${actionId} (${label}); nothing was changed.`;
    const session = this.store.getSession(pa.session_id);
    if (session) {
      const native = session.native || { provider: session.provider, history: [], notes: [] };
      native.notes = [...(native.notes || []), note];
      this.store.saveSessionNative(session.id, native.provider || session.provider, native);
      this.store.addMessage(session.id, 'note', { text: status === 'confirmed' ? `✅ Confirmed: ${label}` : `✖ Rejected: ${label}`, result });
    }
    return { id: actionId, status, result };
  }
}
