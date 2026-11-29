// Embedded AI Growth Analyst — chat drawer.
import { h, api, state, toast, route, refreshMeta, fmt } from './app.js';
import { renderMarkdown } from './md.js';

const chat = { sessionId: null, sessions: [], busy: false, status: null, showHistory: false, actions: new Map() };
let root; let body; let input; let sendBtn; let histBox; let headSub;

const SUGGESTIONS = [
  'Give me a 30-second status: are we on track for the targets?',
  'Which campaigns should we scale, fix or stop — and why?',
  'Where is the biggest leak in our funnel, and how many attendees could we recover?',
  'What drove the change in registrations over the last 7 days?',
  'Create tasks for the top 2 fixes, with owners and due dates.',
  'What is our attendance rate by gender?',
];

export function initChat() {
  root = document.getElementById('chat');
  try { chat.sessionId = localStorage.getItem('gc-session') || null; } catch { /* ignore */ }
  headSub = h('div', { class: 'subtle', text: '' });
  histBox = h('div', { class: 'chat-sessions hidden' });
  body = h('div', { class: 'chat-body', 'aria-live': 'polite' });
  input = h('textarea', { class: 'input', rows: '1', placeholder: 'Ask about performance, problems or next actions…', 'aria-label': 'Message the analyst', onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }, oninput: () => { input.style.height = 'auto'; input.style.height = `${Math.min(140, input.scrollHeight)}px`; } });
  sendBtn = h('button', { class: 'btn primary', type: 'submit', text: 'Send' });
  root.replaceChildren(
    h('div', { class: 'chat-head' },
      h('div', { class: 'grow' }, h('div', { text: '✦ Growth Analyst' }), headSub),
      h('button', { class: 'btn small', text: 'History', onclick: toggleHistory }),
      h('button', { class: 'btn small', text: 'New', onclick: newChat }),
      h('button', { class: 'btn small ghost', 'aria-label': 'Close analyst', text: '✕', onclick: closeChat })),
    histBox, body,
    h('div', { class: 'chat-foot' }, h('form', { onsubmit: (e) => { e.preventDefault(); send(); } }, input, sendBtn), h('div', { class: 'subtle', id: 'chat-asof-note' })));
  loadStatus();
}

async function loadStatus() {
  chat.status = await api.get('/api/chat/status').catch(() => ({ configured: false, reason: 'Server unreachable' }));
  headSub.textContent = chat.status.configured ? `${chat.status.provider} · ${chat.status.model} · answers from live app data` : 'Not configured';
  if (chat.sessionId) await loadSession(chat.sessionId); else renderEmpty();
}

export function openChat() {
  document.querySelector('.app').classList.add('chat-open');
  updateAsOfNote();
  setTimeout(() => input?.focus(), 50);
}
function closeChat() { document.querySelector('.app').classList.remove('chat-open'); }
function updateAsOfNote() {
  const n = document.getElementById('chat-asof-note');
  if (n) n.textContent = `Answers use the dashboard date (${fmt.date(state.asOf)}) unless you name another. Actions need your confirmation.`;
}

export function askAnalyst(text) {
  openChat();
  if (chat.busy) { toast('The analyst is still answering — try again in a moment.'); return; }
  input.value = text;
  send();
}

async function toggleHistory() {
  chat.showHistory = !chat.showHistory;
  histBox.classList.toggle('hidden', !chat.showHistory);
  if (!chat.showHistory) return;
  chat.sessions = await api.get('/api/chat/sessions');
  histBox.replaceChildren(...(chat.sessions.length ? chat.sessions.map((s) => h('button', { class: s.id === chat.sessionId ? 'active' : '', text: `${s.title || 'Conversation'} · ${s.updated_at.slice(5, 16).replace('T', ' ')}`, onclick: () => { chat.showHistory = false; histBox.classList.add('hidden'); loadSession(s.id); } })) : [h('div', { class: 'subtle', style: 'padding:8px', text: 'No conversations yet.' })]));
}

function newChat() {
  chat.sessionId = null;
  try { localStorage.removeItem('gc-session'); } catch { /* ignore */ }
  chat.actions.clear();
  renderEmpty();
  input.focus();
}

function renderEmpty() {
  body.replaceChildren();
  if (!chat.status?.configured) {
    body.append(h('div', { class: 'setup' },
      h('strong', { text: 'The AI analyst needs an API key' }),
      h('div', { text: chat.status?.reason || '' }),
      h('div', { html: 'Create <code>growth-center/.env</code> with one of:<br><code>ANTHROPIC_API_KEY=…</code> (Claude, default model claude-opus-5-5)<br><code>GEMINI_API_KEY=…</code> (Google AI Studio free tier)<br>then restart <code>npm start</code>. Everything else in the app works without it.' })));
    return;
  }
  body.append(h('div', { class: 'setup' },
    h('div', { text: 'I answer from the Growth Center\'s live data (the same engine as the dashboard), show my analysis steps, and propose tasks or campaign changes for you to confirm.' }),
    h('div', { class: 'chips' }, SUGGESTIONS.map((s) => h('button', { class: 'chip', text: s, onclick: () => { input.value = s; send(); } })))));
}

async function loadSession(id) {
  try {
    const s = await api.get(`/api/chat/sessions/${id}`);
    chat.sessionId = s.id;
    try { localStorage.setItem('gc-session', s.id); } catch { /* ignore */ }
    chat.actions = new Map(s.actions.map((a) => [a.id, a]));
    body.replaceChildren();
    if (!s.messages.length) { renderEmpty(); return; }
    for (const m of s.messages) {
      if (m.role === 'user') body.append(h('div', { class: 'msg user', text: m.content.text }));
      else if (m.role === 'note') body.append(h('div', { class: 'msg note', text: m.content.text }));
      else {
        const wrap = h('div', { class: 'msg assistant' });
        if (m.content.tools?.length) wrap.append(traceBox(m.content.tools));
        if (m.content.error) wrap.append(h('div', { class: 'msg error', text: m.content.error }));
        if (m.content.text) wrap.append(h('div', { class: 'md', html: renderMarkdown(m.content.text) }));
        for (const pid of m.content.proposals || []) { const a = chat.actions.get(pid); if (a) wrap.append(proposalCard({ ...a.action, proposal_id: a.id, status: a.status, result: a.result })); }
        body.append(wrap);
      }
    }
    body.scrollTop = body.scrollHeight;
  } catch {
    chat.sessionId = null;
    renderEmpty();
  }
}

function traceBox(tools, open = false) {
  const list = h('ol');
  for (const t of tools) list.append(traceItem(t));
  const d = h('details', { class: 'trace' }, h('summary', { text: `Analysis steps (${tools.length})` }), list);
  if (open) d.open = true;
  return d;
}
function traceItem(t) {
  return h('li', {}, h('code', { text: t.name }), ' ', h('span', { class: t.ok === false ? 'pill bad' : '', text: t.summary || 'running…' }), t.input && Object.keys(t.input).length ? h('div', { class: 'subtle', text: JSON.stringify(t.input).slice(0, 220) }) : null);
}

function label(k, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (k === 'campaign_id') return state.meta?.campaigns.find((c) => c.campaign_id === v)?.campaign_name || v;
  if (k === 'owner_id') return state.meta?.team.find((t) => t.owner_id === v)?.owner_name || v;
  if (k === 'due_date') return fmt.date(v);
  if (typeof v === 'number' && k.includes('inr')) return fmt.inr(v);
  return String(v);
}

const ACTION_LABEL = { create_task: 'Create task', update_task: 'Update task', update_campaign: 'Update campaign', update_initiative: 'Update initiative' };
function proposalCard(p) {
  const card = h('div', { class: 'proposal' });
  const draw = () => {
    const fields = p.payload || {};
    const statusPill = p.status === 'confirmed' ? h('span', { class: 'pill good', text: '✓ Confirmed' }) : p.status === 'rejected' ? h('span', { class: 'pill neutral', text: '✕ Rejected' }) : h('span', { class: 'pill warn', text: '◆ Awaiting your confirmation' });
    const dl = h('dl');
    if (p.id && p.type !== 'create_task') dl.append(h('dt', { text: 'target' }), h('dd', { text: p.type === 'update_campaign' ? label('campaign_id', p.id) : p.id }));
    for (const [k, v] of Object.entries(fields)) {
      if (['source'].includes(k) || v === null || v === undefined) continue;
      const before = p.before && k in p.before ? ` (was ${label(k, p.before[k])})` : '';
      dl.append(h('dt', { text: k.replace(/_id$/, '').replace(/_/g, ' ') }), h('dd', { text: `${label(k, v)}${before}` }));
    }
    if (p.rationale) dl.append(h('dt', { text: 'why' }), h('dd', { text: p.rationale }));
    if (p.evidence && !fields.evidence) dl.append(h('dt', { text: 'evidence' }), h('dd', { text: p.evidence }));
    const btns = p.status === 'pending' ? h('div', { class: 'row' },
      h('button', { class: 'btn primary small', text: 'Confirm', onclick: () => decide('confirm') }),
      h('button', { class: 'btn small', text: 'Reject', onclick: () => decide('reject') })) : p.result && p.status === 'confirmed' ? h('div', { class: 'subtle', text: p.result.task_id ? `Done — ${p.result.created ? 'created' : 'updated'} ${p.result.task_id} (see Tasks).` : 'Done — change applied and logged.' }) : null;
    card.replaceChildren(h('div', { class: 'p-title' }, h('span', { text: ACTION_LABEL[p.type] || p.type }), statusPill), dl, btns);
  };
  const decide = async (d) => {
    try {
      const r = await api.post(`/api/chat/actions/${p.proposal_id}/${d}`);
      p.status = r.status; p.result = r.result;
      draw();
      toast(d === 'confirm' ? 'Action applied — logged in the change log' : 'Proposal rejected');
      if (d === 'confirm') { await refreshMeta(); route(); }
      body.append(h('div', { class: 'msg note', text: d === 'confirm' ? '✅ Confirmed — the analyst will see this on your next message.' : '✖ Rejected — the analyst will see this on your next message.' }));
    } catch (e) { toast(e.message, true); }
  };
  draw();
  return card;
}

async function send() {
  const text = input.value.trim();
  if (!text || chat.busy) return;
  if (!chat.status?.configured) { toast('Configure an AI provider key first (see the analyst panel).', true); return; }
  chat.busy = true; sendBtn.disabled = true;
  input.value = ''; input.style.height = 'auto';
  if (!chat.sessionId) body.replaceChildren();
  body.append(h('div', { class: 'msg user', text }));
  const wrap = h('div', { class: 'msg assistant' });
  const tools = [];
  const trace = traceBox(tools, true);
  trace.classList.add('hidden');
  const list = trace.querySelector('ol');
  const typing = h('div', { class: 'typing', 'aria-label': 'Analyst is working' }, h('span'), h('span'), h('span'));
  const textBox = h('div', { class: 'md' });
  let fullText = '';
  wrap.append(trace, textBox, typing);
  body.append(wrap);
  body.scrollTop = body.scrollHeight;
  const items = new Map();
  try {
    const res = await fetch(`/api/chat/sessions/${chat.sessionId || 'new'}/messages`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, as_of: state.asOf }) });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const ev = chunk.match(/^event: (.+)$/m)?.[1];
        const dataLine = chunk.match(/^data: (.*)$/m)?.[1];
        if (!ev || !dataLine) continue;
        const data = JSON.parse(dataLine);
        if (ev === 'session') { chat.sessionId = data.session_id; try { localStorage.setItem('gc-session', data.session_id); } catch { /* ignore */ } }
        else if (ev === 'tool_call') { trace.classList.remove('hidden'); const li = traceItem({ name: data.name, input: data.input }); items.set(data.id, li); list.append(li); tools.push(data); trace.querySelector('summary').textContent = `Analysis steps (${tools.length})`; }
        else if (ev === 'tool_result') { const li = items.get(data.id); if (li) li.replaceWith(traceItem({ name: data.name, ok: data.ok, summary: data.summary })); }
        else if (ev === 'text') { fullText += (fullText ? '\n\n' : '') + data.text; textBox.innerHTML = renderMarkdown(fullText); }
        else if (ev === 'proposal') { const card = proposalCard(data); wrap.insertBefore(card, typing); }
        else if (ev === 'error') { wrap.insertBefore(h('div', { class: 'msg error', text: data.message }), typing); }
        body.scrollTop = body.scrollHeight;
      }
    }
  } catch (e) {
    wrap.insertBefore(h('div', { class: 'msg error', text: `Request failed: ${e.message}` }), typing);
  } finally {
    typing.remove();
    trace.open = false;
    chat.busy = false; sendBtn.disabled = false;
    body.scrollTop = body.scrollHeight;
  }
}

window.addEventListener('hashchange', updateAsOfNote);
