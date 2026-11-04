/* ==========================================================================
   Paramorph — AI evaluation: analysis, prompt building, pluggable agents
   Bring your own agent: Claude, OpenAI-compatible, Gemini, Ollama, OpenCode,
   CLI agents (Claude Code, Codex, Gemini CLI…) via the local Agent Bridge,
   or any HTTP webhook.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const { esc, store, sig, designLabel, fmt } = DE.util;

  /* ======================================================================
     1. Deterministic analysis (also used as context for LLM agents)
     ====================================================================== */
  const A = DE.analysis = {};

  A.objectivesList = function () {
    const S = DE.state;
    return Object.entries(S.objectives)
      .filter(([k, o]) => o && o.dir && DE.dim(k))
      .map(([k, o]) => ({ key: k, dir: o.dir, w: +o.w || 1 }));
  };

  // Non-dominated set for the given objectives [{key, dir}]
  A.pareto = function (rows, objs) {
    if (!objs.length) return [];
    const val = (r, o) => (o.dir === 'max' ? -1 : 1) * r.values[o.key];
    const ok = rows.filter((r) => objs.every((o) => isFinite(r.values[o.key])));
    return ok.filter((a) => !ok.some((b) => b !== a &&
      objs.every((o) => val(b, o) <= val(a, o)) && objs.some((o) => val(b, o) < val(a, o))));
  };

  // Weighted, normalised score 0–100 (best = 100)
  A.score = function (rows, objs) {
    if (!objs.length) return new Map();
    const ext = {};
    objs.forEach((o) => { ext[o.key] = d3.extent(rows, (r) => r.values[o.key]); });
    const wsum = d3.sum(objs, (o) => o.w) || 1;
    const out = new Map();
    rows.forEach((r) => {
      let s = 0;
      for (const o of objs) {
        const [lo, hi] = ext[o.key], v = r.values[o.key];
        if (!isFinite(v)) return;
        let n = hi === lo ? 1 : (v - lo) / (hi - lo);
        if (o.dir === 'min') n = 1 - n;
        s += n * o.w;
      }
      out.set(r.id, Math.round((s / wsum) * 100));
    });
    return out;
  };

  A.pearson = function (xs, ys) {
    const n = xs.length; if (n < 3) return NaN;
    const mx = d3.mean(xs), my = d3.mean(ys);
    let num = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { const a = xs[i] - mx, b = ys[i] - my; num += a * b; dx += a * a; dy += b * b; }
    return dx && dy ? num / Math.sqrt(dx * dy) : NaN;
  };

  A.summarize = function (rows) {
    const S = DE.state;
    const dims = S.dims.filter((d) => d.numeric && d.kind !== 'rating' && !S.hidden.has(d.key));
    const ins = dims.filter((d) => d.kind === 'in'), outs = dims.filter((d) => d.kind === 'out');
    const objs = A.objectivesList();
    const stats = dims.map((d) => {
      const v = rows.map((r) => r.values[d.key]).filter(isFinite);
      return { d, min: d3.min(v), max: d3.max(v), mean: d3.mean(v), median: d3.median(v), n: new Set(v).size };
    });
    const drivers = outs.map((o) => ({
      out: o.key,
      by: ins.map((i) => {
        const pairs = rows.filter((r) => isFinite(r.values[i.key]) && isFinite(r.values[o.key]));
        return { in: i.key, r: A.pearson(pairs.map((p) => p.values[i.key]), pairs.map((p) => p.values[o.key])) };
      }).filter((x) => isFinite(x.r)).sort((a, b) => Math.abs(b.r) - Math.abs(a.r))
    }));
    const front = A.pareto(rows, objs);
    const scores = A.score(rows, objs);
    const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
    return { rows, dims, ins, outs, stats, drivers, objs, front, scores, ranked };
  };

  A.reportMarkdown = function (sum, scopeLabel) {
    const S = DE.state;
    const L = [];
    L.push(`## Offline analysis — ${sum.rows.length} designs (${scopeLabel})`);
    if (!sum.objs.length) {
      L.push('> No goals set. Open **Goals** above and mark results as **Lower** or **Higher** is better to get rankings and a Pareto front.');
    } else {
      L.push(`**Objectives:** ${sum.objs.map((o) => `${o.dir === 'min' ? '↓' : '↑'} ${o.key}${o.w !== 1 ? ` ×${o.w}` : ''}`).join(' · ')}`);
      const top = sum.ranked.slice(0, 10);
      L.push('### Top designs by weighted score');
      const T = ['| Design | Score | ' + sum.objs.map((o) => o.key).join(' | ') + ' |', '|---|---:|' + sum.objs.map(() => '---:').join('|') + '|'];
      top.forEach(([id, sc]) => {
        const r = S.byId.get(id);
        T.push(`| ${designLabel(id)} | ${sc} | ` + sum.objs.map((o) => fmt(r.values[o.key])).join(' | ') + ' |');
      });
      L.push(T.join('\n'));
      L.push(`### Pareto front`);
      L.push(`${sum.front.length} non-dominated design${sum.front.length === 1 ? '' : 's'}: ` +
        sum.front.slice(0, 24).map((r) => designLabel(r.id)).join(', ') + (sum.front.length > 24 ? ', …' : '') + '.');
    }
    if (sum.drivers.length && sum.ins.length) {
      L.push('### What drives each output');
      L.push('Strongest linear correlations (Pearson r) between inputs and outputs:');
      sum.drivers.forEach((dv) => {
        const t = dv.by.slice(0, 3).map((b) => `${b.in} (${b.r > 0 ? '+' : ''}${b.r.toFixed(2)})`).join(', ');
        if (t) L.push(`- **${dv.out}** ← ${t}`);
      });
    }
    L.push('### Ranges');
    L.push(['| Dimension | Min | Median | Max |', '|---|---:|---:|---:|'].concat(sum.stats.map((s) => `| ${s.d.kind === 'in' ? 'in: ' : s.d.kind === 'out' ? 'out: ' : ''}${s.d.key} | ${fmt(s.min)} | ${fmt(s.median)} | ${fmt(s.max)} |`)).join('\n'));
    if (sum.ranked.length) {
      L.push('```json\n' + JSON.stringify({ top: sum.ranked.slice(0, 10).map(([id]) => designLabel(id)), scores: Object.fromEntries(sum.ranked.slice(0, 30).map(([id, s]) => [designLabel(id), s])) }) + '\n```');
    }
    return L.join('\n\n');
  };

  /* ======================================================================
     2. Prompt building
     ====================================================================== */
  A.SYSTEM = `You are a design-space evaluation agent embedded in Paramorph, an open-source tool architects and engineers use to compare parametric design options.

You receive a dataset of design options. Columns prefixed "in:" are input parameters (design decisions); "out:" columns are simulated or computed results. Each design has an ID like D-0012.

Rules:
- Base every claim on the data provided. Quote real values. If something cannot be determined from the data, say so.
- Respect the user's objectives (minimise / maximise, weights) and brief. If no objectives are given, infer sensible ones from the column names and state your assumptions.
- Always refer to designs by their ID (e.g. D-0012) so the user can click them.
- Be concise and structured: use short Markdown headings, bullet points and small tables.
- Typical structure: Summary · Recommended designs (ranked, with why) · Trade-offs · What drives the results · Next steps / caveats.
- At the very end, output ONE fenced \`\`\`json block: {"top": ["D-0001", ...], "scores": {"D-0001": 0-100, ...}} with your ranked shortlist (max 15) and a 0–100 score for each design you evaluated (max 40). No text after it.`;

  function sampleRows(rows, max, sum) {
    if (rows.length <= max) return { rows, note: '' };
    const pick = new Map();
    sum.front.forEach((r) => pick.set(r.id, r));
    sum.ranked.slice(0, Math.floor(max / 3)).forEach(([id]) => pick.set(id, DE.state.byId.get(id)));
    const rest = rows.filter((r) => !pick.has(r.id));
    const step = rest.length / Math.max(1, max - pick.size);
    for (let i = 0; pick.size < max && i < rest.length; i += step) pick.set(rest[Math.floor(i)].id, rest[Math.floor(i)]);
    return {
      rows: [...pick.values()].sort((a, b) => a.id - b.id),
      note: `NOTE: ${rows.length} designs in scope; showing ${pick.size} (all Pareto-front designs, the top weighted designs, and an even sample of the rest). Summary statistics below cover all ${rows.length}.`
    };
  }

  A.buildContext = function ({ rows, scopeLabel, brief, maxRows = 250, focus }) {
    const S = DE.state;
    const sum = A.summarize(rows);
    const dims = S.dims.filter((d) => !S.hidden.has(d.key) && (d.kind !== 'rating' || rows.some((r) => r.values.Rating > 0)));
    const { rows: shown, note } = sampleRows(rows, maxRows, sum);
    const header = ['id'].concat(S.dataset.titleCol ? ['name'] : [], dims.map((d) => (d.kind === 'in' ? 'in:' : d.kind === 'out' ? 'out:' : '') + d.key));
    const csv = [header.join(',')].concat(shown.map((r) =>
      [designLabel(r.id)].concat(S.dataset.titleCol ? [JSON.stringify(r.title || '')] : [], dims.map((d) => {
        const v = r.values[d.key];
        return typeof v === 'number' ? (isFinite(v) ? sig(v) : '') : JSON.stringify(v);
      })).join(','))).join('\n');

    const obj = sum.objs.length
      ? sum.objs.map((o) => `- ${o.dir === 'min' ? 'MINIMISE' : 'MAXIMISE'} ${o.key} (weight ${o.w})`).join('\n')
      : '- (none set by the user — infer and state assumptions)';
    const marks = Object.entries(S.settings.dimMark || {}).filter(([, m]) => m && m.value !== '' && m.value != null)
      .map(([k, m]) => `- ${k}: target ${m.value}${m.prefix ? ' (' + m.prefix + ')' : ''}`).join('\n');
    const stats = sum.stats.map((s) => `- ${s.d.kind}:${s.d.key}: min ${fmt(s.min)}, median ${fmt(s.median)}, max ${fmt(s.max)}, ${s.n} distinct`).join('\n');
    const drivers = sum.drivers.map((dv) => `- ${dv.out}: ` + dv.by.slice(0, 4).map((b) => `${b.in} r=${b.r.toFixed(2)}`).join(', ')).join('\n');
    const pre = sum.ranked.length ? sum.ranked.slice(0, 10).map(([id, s]) => `${designLabel(id)}=${s}`).join(', ') : 'n/a';

    return `# Study
Name: ${S.settings.studyInfo.name || S.dataset.name || 'Untitled'}
Scope: ${scopeLabel} — ${rows.length} of ${S.rows.length} designs

# User brief
${brief || '(none)'}

# Objectives
${obj}
${marks ? '\n# Targets / thresholds\n' + marks + '\n' : ''}
# Precomputed statistics (all designs in scope)
${stats}

# Input→output correlations (Pearson r)
${drivers || 'n/a'}

# Precomputed weighted score (0–100, from objectives): ${pre}
# Pareto front size: ${sum.front.length}${sum.front.length ? ' — ' + sum.front.slice(0, 30).map((r) => designLabel(r.id)).join(', ') : ''}
${focus ? '\n# Design in focus\n' + focus + '\n' : ''}
# Data (CSV)
${note}
\`\`\`csv
${csv}
\`\`\``;
  };

  /* ======================================================================
     3. Agent registry
     ====================================================================== */
  const KEY = 'de.agents.v1', ACTIVE = 'de.agents.active';

  const TYPES = {
    builtin: { label: 'Built-in analyst (offline)', fields: [], help: 'Runs entirely in your browser. Ranks designs from your objectives, finds the Pareto front and the strongest input→output correlations. No key, no network.' },
    anthropic: { label: 'Anthropic · Claude API', fields: ['apiKey', 'model', 'baseUrl', 'maxTokens'], defaults: { baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5', maxTokens: 4096 }, help: 'Calls the Claude Messages API directly from your browser. Get a key at console.anthropic.com. The key is stored only in this browser.' },
    openai: { label: 'OpenAI-compatible', fields: ['baseUrl', 'apiKey', 'model', 'maxTokens'], defaults: { baseUrl: 'https://api.openai.com/v1', model: '', maxTokens: 4096 }, help: 'Any /chat/completions endpoint: OpenAI, OpenRouter, Groq, Together, Mistral, DeepSeek, LM Studio, vLLM, LiteLLM…' },
    gemini: { label: 'Google Gemini API', fields: ['apiKey', 'model', 'baseUrl'], defaults: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-flash' }, help: 'Calls generateContent with an API key from Google AI Studio.' },
    ollama: { label: 'Ollama (local models)', fields: ['baseUrl', 'model'], defaults: { baseUrl: 'http://localhost:11434/v1', model: 'llama3.1' }, help: 'Runs a model on your own computer. Start Ollama with OLLAMA_ORIGINS="*" so the browser may call it.' },
    opencode: { label: 'OpenCode server', fields: ['baseUrl', 'model', 'agentName', 'apiKey'], defaults: { baseUrl: 'http://127.0.0.1:4096', model: '', agentName: '' }, help: 'Talks to a running `opencode serve --cors <this site’s origin>`. Model is optional, as provider/model (e.g. anthropic/claude-sonnet-5-5). Password = OPENCODE_SERVER_PASSWORD, if set.' },
    bridge: { label: 'CLI agent via Agent Bridge', fields: ['baseUrl', 'agentName', 'apiKey'], defaults: { baseUrl: 'http://127.0.0.1:8765', agentName: 'claude-code' }, help: 'Runs coding agents installed on your computer — Claude Code, OpenCode, Codex CLI, Gemini CLI, or any command — through the small bridge in /agent-bridge (node agent-bridge/server.mjs). Token = DE_BRIDGE_TOKEN, if set.' },
    webhook: { label: 'Custom HTTP endpoint', fields: ['baseUrl', 'apiKey', 'headers'], defaults: { baseUrl: '' }, help: 'POSTs {system, messages, prompt, agent} as JSON. Respond with {"text": "..."} (or "output" / "content" / plain text). Works with n8n, Zapier, Flowise, your own server…' }
  };
  DE.agentTypes = TYPES;

  const FIELD_LABELS = {
    apiKey: 'API key / token', model: 'Model', baseUrl: 'Base URL', maxTokens: 'Max output tokens',
    agentName: 'Agent name', headers: 'Extra headers (JSON)'
  };
  DE.agentFieldLabels = FIELD_LABELS;

  const DEFAULT_AGENTS = [
    { id: 'builtin', name: 'Built-in analyst', type: 'builtin', builtin: true },
    { id: 'claude', name: 'Claude (API)', type: 'anthropic', ...TYPES.anthropic.defaults, apiKey: '' },
    { id: 'claude-code', name: 'Claude Code (bridge)', type: 'bridge', ...TYPES.bridge.defaults, agentName: 'claude-code' },
    { id: 'opencode', name: 'OpenCode (server)', type: 'opencode', ...TYPES.opencode.defaults }
  ];

  DE.agents = {
    list() {
      const saved = store.get(KEY, null);
      const list = Array.isArray(saved) && saved.length ? saved : DEFAULT_AGENTS.map((a) => ({ ...a }));
      if (!list.some((a) => a.type === 'builtin')) list.unshift({ ...DEFAULT_AGENTS[0] });
      return list;
    },
    save(list) { store.set(KEY, list); DE.emit('agents'); },
    get(id) { return this.list().find((a) => a.id === id); },
    activeId() { const id = store.get(ACTIVE, 'builtin'); return this.get(id) ? id : 'builtin'; },
    setActive(id) { store.set(ACTIVE, id); },
    upsert(agent) {
      const list = this.list();
      const i = list.findIndex((a) => a.id === agent.id);
      if (i >= 0) list[i] = agent; else list.push(agent);
      this.save(list);
    },
    remove(id) { this.save(this.list().filter((a) => a.id !== id || a.builtin)); },
    newId() { return 'agent-' + Math.random().toString(36).slice(2, 8); },
    presets: [
      { label: 'Claude API', type: 'anthropic', name: 'Claude' },
      { label: 'OpenAI', type: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
      { label: 'OpenRouter', type: 'openai', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
      { label: 'Gemini', type: 'gemini', name: 'Gemini' },
      { label: 'Ollama', type: 'ollama', name: 'Ollama' },
      { label: 'LM Studio', type: 'openai', name: 'LM Studio', baseUrl: 'http://localhost:1234/v1' },
      { label: 'OpenCode', type: 'opencode', name: 'OpenCode' },
      { label: 'Claude Code', type: 'bridge', name: 'Claude Code', agentName: 'claude-code' },
      { label: 'Codex CLI', type: 'bridge', name: 'Codex CLI', agentName: 'codex' },
      { label: 'Gemini CLI', type: 'bridge', name: 'Gemini CLI', agentName: 'gemini-cli' },
      { label: 'OpenCode CLI', type: 'bridge', name: 'OpenCode CLI', agentName: 'opencode' },
      { label: 'Webhook', type: 'webhook', name: 'My endpoint' }
    ]
  };

  /* ======================================================================
     4. Providers
     ====================================================================== */
  async function http(url, opts, label) {
    let res;
    try { res = await fetch(url, opts); }
    catch (e) {
      throw new Error(`Could not reach ${label} at ${url}. Check that it is running, the URL is right, and that it allows requests from this page (CORS).`);
    }
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch (e) {}
    if (!res.ok) {
      const msg = (json && (json.error && (json.error.message || json.error) || json.message || json.detail)) || text.slice(0, 400);
      throw new Error(`${label} returned ${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    }
    return json ?? text;
  }
  const trimSlash = (u) => String(u || '').replace(/\/+$/, '');
  const extraHeaders = (a) => { try { return a.headers ? JSON.parse(a.headers) : {}; } catch (e) { throw new Error('Extra headers must be valid JSON.'); } };
  const flatten = (system, messages) => `${system}\n\n` + messages.map((m) => (m.role === 'user' ? '## USER\n' : '## ASSISTANT\n') + m.content).join('\n\n');

  const providers = {
    async builtin(agent, { messages, ctx }) {
      return A.reportMarkdown(ctx.summary, ctx.scopeLabel) +
        (ctx.custom ? '\n\n> The built-in analyst computes statistics only. To ask free-form questions, add an LLM agent under **Manage**.' : '');
    },

    async anthropic(a, { system, messages, signal }) {
      if (!a.apiKey) throw new Error('Add your Anthropic API key in Manage agents.');
      const j = await http(trimSlash(a.baseUrl || TYPES.anthropic.defaults.baseUrl) + '/v1/messages', {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', 'x-api-key': a.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', ...extraHeaders(a) },
        body: JSON.stringify({ model: a.model || TYPES.anthropic.defaults.model, max_tokens: +a.maxTokens || 4096, system, messages })
      }, 'Anthropic API');
      return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    },

    async openai(a, { system, messages, signal }) {
      if (!a.model) throw new Error('Set a model name for this agent (Manage agents).');
      const headers = { 'content-type': 'application/json', ...extraHeaders(a) };
      if (a.apiKey) headers.authorization = 'Bearer ' + a.apiKey;
      const body = { model: a.model, messages: [{ role: 'system', content: system }, ...messages] };
      if (+a.maxTokens) body.max_tokens = +a.maxTokens;
      const j = await http(trimSlash(a.baseUrl) + '/chat/completions', { method: 'POST', signal, headers, body: JSON.stringify(body) }, a.name || 'Endpoint');
      const c = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      return Array.isArray(c) ? c.map((p) => p.text || '').join('') : (c || '');
    },

    async ollama(a, opts) { return providers.openai({ ...a, model: a.model || 'llama3.1' }, opts); },

    async gemini(a, { system, messages, signal }) {
      if (!a.apiKey) throw new Error('Add your Gemini API key in Manage agents.');
      const url = `${trimSlash(a.baseUrl || TYPES.gemini.defaults.baseUrl)}/models/${encodeURIComponent(a.model || TYPES.gemini.defaults.model)}:generateContent?key=${encodeURIComponent(a.apiKey)}`;
      const j = await http(url, {
        method: 'POST', signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }))
        })
      }, 'Gemini API');
      const parts = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts;
      return (parts || []).map((p) => p.text || '').join('');
    },

    // OpenCode server: send with prompt_async, then poll the session so the answer
    // streams in, tools are switched off (an evaluation never needs to touch files),
    // and errors / permission waits surface instead of hanging silently.
    async opencode(a, { system, messages, signal, session, onProgress }) {
      const base = trimSlash(a.baseUrl || TYPES.opencode.defaults.baseUrl);
      const headers = { 'content-type': 'application/json' };
      if (a.apiKey) headers.authorization = 'Basic ' + btoa('opencode:' + a.apiKey);
      const get = (path) => http(base + path, { headers, signal }, 'OpenCode');
      if (!session.opencodeId) {
        const s = await http(base + '/session', { method: 'POST', signal, headers, body: JSON.stringify({ title: 'Paramorph evaluation' }) }, 'OpenCode');
        session.opencodeId = s.id;
      }
      const sid = encodeURIComponent(session.opencodeId);
      const last = messages[messages.length - 1].content;
      const NO_TOOLS = ['bash', 'edit', 'write', 'read', 'grep', 'glob', 'list', 'patch', 'multiedit', 'webfetch', 'websearch', 'codesearch', 'task', 'todowrite', 'todoread', 'skill', 'lsp_diagnostics', 'lsp_hover'];
      const body = { parts: [{ type: 'text', text: last }], system, tools: Object.fromEntries(NO_TOOLS.map((t) => [t, false])) };
      if (a.model && a.model.includes('/')) { const [providerID, ...rest] = a.model.split('/'); body.model = { providerID, modelID: rest.join('/') }; }
      if (a.agentName) body.agent = a.agentName;

      const textOf = (list) => list.flatMap((m) => (m.parts || []).filter((p) => p.type === 'text' && p.text).map((p) => p.text)).join('\n\n');
      const before = await get(`/session/${sid}/message`).catch(() => []);
      const known = new Set((Array.isArray(before) ? before : []).map((m) => m.info && m.info.id));

      // Prefer the async endpoint; fall back to the blocking one on older OpenCode versions.
      let asyncOk = true;
      try {
        await http(`${base}/session/${sid}/prompt_async`, { method: 'POST', signal, headers, body: JSON.stringify(body) }, 'OpenCode');
      } catch (e) {
        if (!/ 40[45]:/.test(e.message)) throw e;
        asyncOk = false;
      }
      if (!asyncOk) {
        const j = await http(`${base}/session/${sid}/message`, { method: 'POST', signal, headers, body: JSON.stringify(body) }, 'OpenCode');
        if (j.info && j.info.error) throw new Error('OpenCode: ' + ((j.info.error.data && j.info.error.data.message) || j.info.error.name));
        return textOf([j]);
      }

      const abort = () => { fetch(`${base}/session/${sid}/abort`, { method: 'POST', headers }).catch(() => {}); };
      signal && signal.addEventListener('abort', abort, { once: true });
      const started = Date.now();
      let seenAssistant = false, idleTicks = 0;
      while (true) {
        if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
        await new Promise((r) => setTimeout(r, 1200));
        const list = (await get(`/session/${sid}/message`)) || [];
        const fresh = list.filter((m) => m.info && !known.has(m.info.id) && m.info.role === 'assistant');
        const err = fresh.map((m) => m.info.error).find(Boolean);
        if (err) throw new Error('OpenCode: ' + ((err.data && err.data.message) || err.name || 'unknown error'));
        const tools = fresh.flatMap((m) => (m.parts || []).filter((p) => p.type === 'tool'));
        const pendingTool = tools.find((p) => p.state && (p.state.status === 'pending' || p.state.status === 'running'));
        const text = textOf(fresh);
        if (fresh.length) seenAssistant = true;
        onProgress && onProgress(text, pendingTool ? `using tool: ${pendingTool.tool}` : fresh.length ? 'writing…' : 'thinking…');
        let busy = true;
        try { const st = await get('/session/status'); const s = st && st[session.opencodeId]; busy = !!(s && s.type && s.type !== 'idle'); } catch (e) { busy = !fresh.length || !fresh[fresh.length - 1].info.time?.completed; }
        const done = seenAssistant && fresh[fresh.length - 1].info.time && fresh[fresh.length - 1].info.time.completed;
        idleTicks = busy ? 0 : idleTicks + 1;
        if ((done && !busy) || (seenAssistant && idleTicks >= 3)) return text;
        if (!seenAssistant && idleTicks >= 8) throw new Error('OpenCode accepted the request but did not start answering. Check the terminal running `opencode serve` — the model may need you to sign in (opencode auth login) or the provider may be unavailable.');
        if (Date.now() - started > 15 * 60 * 1000) { abort(); throw new Error('OpenCode did not finish within 15 minutes.'); }
      }
    },

    async bridge(a, { system, messages, signal }) {
      const base = trimSlash(a.baseUrl || TYPES.bridge.defaults.baseUrl);
      const headers = { 'content-type': 'application/json' };
      if (a.apiKey) headers['x-bridge-token'] = a.apiKey;
      const j = await http(base + '/run', {
        method: 'POST', signal, headers,
        body: JSON.stringify({ agent: a.agentName || 'claude-code', system, prompt: flatten(system, messages) })
      }, 'Agent Bridge');
      return typeof j === 'string' ? j : (j.text || j.output || '');
    },

    async webhook(a, { system, messages, signal }) {
      if (!a.baseUrl) throw new Error('Set the endpoint URL for this agent.');
      const headers = { 'content-type': 'application/json', ...extraHeaders(a) };
      if (a.apiKey) headers.authorization = 'Bearer ' + a.apiKey;
      const j = await http(a.baseUrl, {
        method: 'POST', signal, headers,
        body: JSON.stringify({ agent: a.name, system, messages, prompt: flatten(system, messages) })
      }, a.name || 'Webhook');
      if (typeof j === 'string') return j;
      return j.text || j.output || j.content || j.message || JSON.stringify(j, null, 2);
    }
  };

  DE.runAgent = async function (agent, opts) {
    const fn = providers[agent.type];
    if (!fn) throw new Error('Unknown agent type: ' + agent.type);
    return fn(agent, opts);
  };

  DE.testAgent = async function (agent) {
    if (agent.type === 'builtin') return 'Ready.';
    if (agent.type === 'bridge') {
      const base = trimSlash(agent.baseUrl || TYPES.bridge.defaults.baseUrl);
      const headers = agent.apiKey ? { 'x-bridge-token': agent.apiKey } : {};
      const j = await http(base + '/agents', { headers }, 'Agent Bridge');
      const names = Object.keys(j.agents || {});
      if (agent.agentName && !names.includes(agent.agentName)) throw new Error(`Bridge is running, but has no agent "${agent.agentName}". Available: ${names.join(', ')}`);
      return 'Bridge reachable. Agents: ' + names.join(', ');
    }
    const text = await DE.runAgent(agent, {
      system: 'You are a connectivity test. Reply with exactly: OK', messages: [{ role: 'user', content: 'Reply with OK.' }],
      session: {}, ctx: {}
    });
    return 'Response: ' + String(text).trim().slice(0, 120);
  };

  /* ======================================================================
     5. Result parsing + Markdown rendering
     ====================================================================== */
  A.parseResult = function (text) {
    const blocks = [...String(text).matchAll(/```json\s*([\s\S]*?)```/gi)];
    const toId = (s) => { const m = String(s).match(/D-?0*(\d+)/i) || String(s).match(/^(\d+)$/); return m ? +m[1] : null; };
    for (let i = blocks.length - 1; i >= 0; i--) {
      try {
        const j = JSON.parse(blocks[i][1]);
        const top = (j.top || j.ranking || []).map(toId).filter((x) => DE.state.byId.has(x));
        const scores = {};
        Object.entries(j.scores || {}).forEach(([k, v]) => { const id = toId(k); if (DE.state.byId.has(id) && isFinite(+v)) scores[id] = Math.round(+v); });
        if (top.length || Object.keys(scores).length) return { top, scores, block: blocks[i][0] };
      } catch (e) { /* not JSON */ }
    }
    return null;
  };

  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/\bD-?(\d{1,6})\b/g, (m, n) => DE.state.byId && DE.state.byId.has(+n) ? `<a class="design-ref" data-id="${+n}">${designLabel(+n)}</a>` : m);
  }

  DE.markdown = function (src) {
    const lines = esc(src).split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      if (/^```/.test(l)) {
        const buf = []; i++;
        while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
        i++; out.push('<pre><code>' + buf.join('\n') + '</code></pre>'); continue;
      }
      if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        const row = (s) => s.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        const head = row(l); i += 2;
        const body = [];
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) body.push(row(lines[i++]));
        out.push('<table><thead><tr>' + head.map((h) => '<th>' + inline(h) + '</th>').join('') + '</tr></thead><tbody>' +
          body.map((r) => '<tr>' + r.map((c) => '<td>' + inline(c) + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
        continue;
      }
      const h = l.match(/^(#{1,4})\s+(.*)$/);
      if (h) { out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); i++; continue; }
      if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
        const ordered = /^\s*\d+[.)]/.test(l);
        const items = [];
        while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ''));
        out.push(`<${ordered ? 'ol' : 'ul'}>` + items.map((t) => '<li>' + inline(t) + '</li>').join('') + `</${ordered ? 'ol' : 'ul'}>`);
        continue;
      }
      if (/^&gt;\s?/.test(l)) {
        const buf = [];
        while (i < lines.length && /^&gt;\s?/.test(lines[i])) buf.push(lines[i++].replace(/^&gt;\s?/, ''));
        out.push('<blockquote>' + inline(buf.join(' ')) + '</blockquote>'); continue;
      }
      if (/^\s*(---|\*\*\*)\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
      if (!l.trim()) { i++; continue; }
      const buf = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*([-*•]|\d+[.)])\s+|&gt;)/.test(lines[i]) && !/^\s*\|.*\|\s*$/.test(lines[i])) buf.push(lines[i++]);
      if (buf.length) out.push('<p>' + inline(buf.join(' ')) + '</p>');
      else i++;
    }
    return out.join('\n');
  };
})(window.DE);
