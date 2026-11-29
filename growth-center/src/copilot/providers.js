// LLM providers behind one small interface:
//   userMessage(text) -> native message
//   toolResultsMessage([{id, name, output, isError}]) -> native message
//   step({system, tools, history}) -> { assistantMessage, text, toolCalls:[{id,name,input}], stopReason }
// History is kept in each provider's native format and replayed verbatim (append-only), which
// preserves Claude thinking blocks and Gemini thought signatures across tool calls.

export function providerConfig(env = process.env) {
  const explicit = (env.LLM_PROVIDER || '').toLowerCase();
  if (explicit === 'mock') return { provider: 'mock', model: 'scripted-mock' };
  if (explicit === 'anthropic' || (!explicit && env.ANTHROPIC_API_KEY)) {
    if (!env.ANTHROPIC_API_KEY) return { provider: null, reason: 'LLM_PROVIDER=anthropic but ANTHROPIC_API_KEY is not set.' };
    return { provider: 'anthropic', model: env.ANTHROPIC_MODEL || 'claude-opus-5-5' };
  }
  if (explicit === 'gemini' || (!explicit && (env.GEMINI_API_KEY || env.GOOGLE_API_KEY))) {
    if (!(env.GEMINI_API_KEY || env.GOOGLE_API_KEY)) return { provider: null, reason: 'LLM_PROVIDER=gemini but GEMINI_API_KEY is not set.' };
    return { provider: 'gemini', model: env.GEMINI_MODEL || 'gemini-3.8-flash' };
  }
  return { provider: null, reason: 'No AI provider configured. Set ANTHROPIC_API_KEY (Claude) or GEMINI_API_KEY (Google AI Studio, free tier) and restart the server.' };
}

export async function createProvider(cfg, env = process.env) {
  if (cfg.provider === 'anthropic') return createAnthropic(cfg, env);
  if (cfg.provider === 'gemini') return createGemini(cfg, env);
  if (cfg.provider === 'mock') return createMock();
  throw new Error(cfg.reason || 'No AI provider configured');
}

// ------------------------------------------------------------------ Anthropic (official SDK)
async function createAnthropic(cfg, env) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const effort = env.ANTHROPIC_EFFORT || 'medium';
  const useFallbacks = (env.ANTHROPIC_FALLBACKS || 'on') !== 'off';
  let minimal = (env.ANTHROPIC_MINIMAL || 'off') === 'on';
  return {
    name: 'anthropic',
    model: cfg.model,
    userMessage: (text) => ({ role: 'user', content: [{ type: 'text', text }] }),
    toolResultsMessage: (results) => ({
      role: 'user',
      content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: JSON.stringify(r.output), ...(r.isError ? { is_error: true } : {}) })),
    }),
    async step({ system, tools, history }) {
      const params = {
        model: cfg.model,
        max_tokens: 16000,
        system: [{ type: 'text', text: system }],
        tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema })),
        messages: history,
        output_config: { effort },
        cache_control: { type: 'ephemeral' },
      };
      let resp;
      try {
        try {
          resp = minimal
            ? await client.messages.create({ model: params.model, max_tokens: params.max_tokens, system: params.system, tools: params.tools, messages: params.messages })
            : useFallbacks
              ? await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
              : await client.messages.create(params);
        } catch (err) {
          // Graceful degradation: if an optional feature (fallbacks / caching / effort) is rejected for this
          // account or model, retry once with a minimal request and keep using it for this process.
          if (!minimal && err instanceof Anthropic.BadRequestError) {
            console.warn(`[analyst] Anthropic rejected optional request features (${err.message}); retrying with a minimal request.`);
            minimal = true;
            resp = await client.messages.create({ model: params.model, max_tokens: params.max_tokens, system: params.system, tools: params.tools, messages: params.messages });
          } else throw err;
        }
      } catch (err) {
        if (err instanceof Anthropic.AuthenticationError) throw new Error('Anthropic rejected the API key (401). Check ANTHROPIC_API_KEY.');
        if (err instanceof Anthropic.RateLimitError) throw new Error('Anthropic rate limit reached (429). Wait a moment and retry.');
        if (err instanceof Anthropic.BadRequestError) throw new Error(`Anthropic rejected the request (400): ${err.message}`);
        if (err instanceof Anthropic.APIError) throw new Error(`Anthropic API error ${err.status ?? ''}: ${err.message}`);
        throw err;
      }
      const content = resp.content;
      if (resp.stop_reason === 'refusal') {
        return { assistantMessage: { role: 'assistant', content }, text: 'The model declined to answer this request.', toolCalls: [], stopReason: 'refusal' };
      }
      const text = content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      const toolCalls = content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input }));
      if (resp.stop_reason === 'max_tokens' && toolCalls.length) {
        return { assistantMessage: null, text: 'The response was cut off (max tokens) while preparing a tool call. Please ask a narrower question.', toolCalls: [], stopReason: 'max_tokens' };
      }
      return { assistantMessage: { role: 'assistant', content }, text, toolCalls, stopReason: resp.stop_reason, usage: resp.usage };
    },
  };
}

// ------------------------------------------------------------------ Google Gemini (REST generateContent)
function toGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  if (Object.keys(schema).length === 0) return { type: 'string', description: 'Value. For in/not_in pass a comma-separated list.' };
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (['additionalProperties', '$schema', 'minItems', 'maxItems'].includes(k)) continue;
    if (k === 'properties') out.properties = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, toGeminiSchema(pv)]));
    else if (k === 'items') out.items = toGeminiSchema(v);
    else out[k] = v;
  }
  if (out.type === 'object' && out.properties && Object.keys(out.properties).length === 0) delete out.properties;
  if (Array.isArray(out.required) && out.required.length === 0) delete out.required;
  return out;
}

async function createGemini(cfg, env) {
  const key = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  const base = env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta';
  const fallbacks = (env.GEMINI_FALLBACK_MODELS ?? 'gemini-3.5-flash,gemini-flash-latest,gemini-3.1-flash-lite').split(',').map((m) => m.trim()).filter(Boolean);
  const models = [...new Set([cfg.model, ...fallbacks])];
  const timeoutMs = Number(env.GEMINI_TIMEOUT_MS || 60000);
  const thinkingLevel = env.GEMINI_THINKING === 'off' ? null : env.GEMINI_THINKING || 'low';
  let current = 0;
  let usedModel = cfg.model;
  return {
    name: 'gemini',
    get model() { return usedModel; },
    userMessage: (text) => ({ role: 'user', parts: [{ text }] }),
    toolResultsMessage: (results) => ({
      role: 'user',
      parts: results.map((r) => ({ functionResponse: { name: r.name, response: r.isError ? { error: r.output } : { result: r.output }, ...(r.providerId ? { id: r.providerId } : {}) } })),
    }),
    async step({ system, tools, history }) {
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: history,
        tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.input_schema) })) }],
        toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      };
      // Free-tier models are often overloaded (503) or slow. Each request has a timeout; busy/failed
      // requests are retried, rotating through fallback models. Once a model answers it stays "sticky".
      const errors = [];
      let json = null;
      for (let attempt = 0; attempt < models.length * 2 && !json; attempt++) {
        const model = models[(current + Math.floor(attempt / 2)) % models.length];
        const thinking = thinkingLevel && /^gemini-3/.test(model) ? { generationConfig: { thinkingConfig: { thinkingLevel } } } : {};
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), timeoutMs);
        try {
          const res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ ...body, ...thinking }),
            signal: ac.signal,
          });
          const j = await res.json().catch(() => ({}));
          if (res.ok) { json = j; current = models.indexOf(model); usedModel = model; break; }
          const msg = `${model}: ${res.status} ${j.error?.message || res.statusText}`;
          errors.push(msg);
          if (![404, 408, 429, 500, 502, 503, 504].includes(res.status)) throw new Error(`Gemini API error — ${msg}`);
          if (res.status === 404) attempt++; // unavailable model: skip its second try
        } catch (e) {
          if (e.message?.startsWith('Gemini API error')) throw e;
          errors.push(`${model}: ${e.name === 'AbortError' ? `no response in ${timeoutMs / 1000}s` : e.message}`);
        } finally {
          clearTimeout(timer);
        }
        if (!json) await new Promise((r) => setTimeout(r, 1500 + attempt * 1000));
      }
      if (!json) throw new Error(`Gemini is busy or unavailable right now (tried ${models.join(', ')}). Please retry in a minute. Details: ${errors.slice(-3).join(' | ')}`);
      const cand = json.candidates?.[0];
      if (!cand?.content) {
        const why = json.promptFeedback?.blockReason || cand?.finishReason || 'no content';
        return { assistantMessage: null, text: `The model returned no answer (${why}).`, toolCalls: [], stopReason: 'blocked' };
      }
      const parts = cand.content.parts || [];
      const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
      const toolCalls = parts.filter((p) => p.functionCall).map((p, i) => ({ id: p.functionCall.id || `gem_${Date.now()}_${i}`, providerId: p.functionCall.id || null, name: p.functionCall.name, input: p.functionCall.args || {} }));
      return { assistantMessage: { role: 'model', parts }, text, toolCalls, stopReason: cand.finishReason };
    },
  };
}

// ------------------------------------------------------------------ Mock (automated tests only)
// Plays back a script: each entry is either {tool: name, input} (tool call) or {text} (final answer),
// or a function (history) -> entry. Not a chatbot — used to test the loop, persistence and actions.
export const mockScript = { queue: [] };

function createMock() {
  return {
    name: 'mock',
    model: 'scripted-mock',
    userMessage: (text) => ({ role: 'user', content: text }),
    toolResultsMessage: (results) => ({ role: 'tool', results }),
    async step({ history }) {
      let next = mockScript.queue.shift();
      if (typeof next === 'function') next = next(history);
      if (!next) return { assistantMessage: { role: 'assistant', content: '(mock: script exhausted)' }, text: '(mock: script exhausted)', toolCalls: [], stopReason: 'end_turn' };
      if (next.tool) {
        const call = { id: `mock_${Math.random().toString(36).slice(2, 8)}`, name: next.tool, input: next.input || {} };
        return { assistantMessage: { role: 'assistant', toolCalls: [call] }, text: next.say || '', toolCalls: [call], stopReason: 'tool_use' };
      }
      return { assistantMessage: { role: 'assistant', content: next.text }, text: next.text, toolCalls: [], stopReason: 'end_turn' };
    },
  };
}
