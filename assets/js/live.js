/* ==========================================================================
   Paramorph — MCP live link
   Connects the page to the local Paramorph MCP server (mcp/server.mjs) so AI
   clients such as OpenCode, Claude Code or Claude Desktop can read the study
   you are looking at and drive the page (filters, picks, scores, goals…).
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const { $, store, debounce } = DE.util;
  const S = DE.state;
  const KEY = 'de.mcp';
  const cfg = Object.assign({ enabled: false, url: 'http://127.0.0.1:8766' }, store.get(KEY, {}));
  let es = null, connected = false, retry = null, rowsSent = null;

  const L = DE.live = {
    get connected() { return connected; },
    get url() { return cfg.url; }
  };

  function setStatus(state) {
    const b = $('#btn-mcp'); if (!b) return;
    b.dataset.state = state;
    b.title = state === 'live' ? `MCP linked (${cfg.url}) — click to unlink` : state === 'connecting' ? 'Connecting to the Paramorph MCP server…' : 'Link this page to the Paramorph MCP server';
    b.setAttribute('aria-pressed', String(state === 'live'));
  }

  function dimsPayload() {
    return S.dims.map((d) => ({
      key: d.key, kind: d.kind, numeric: d.numeric, uniques: d.uniques.slice(0, 200),
      ...(d.numeric ? { min: DE.scaleDomain(d)[0], max: DE.scaleDomain(d)[1] } : {})
    }));
  }
  function filtersPayload() {
    return Object.entries(S.brushes).map(([k, b]) => (DE.dim(k) && DE.dim(k).numeric ? { dim: k, min: b[0], max: b[1] } : { dim: k, values: b }));
  }

  async function pushState(force) {
    if (!connected || !S.rows.length) return;
    const withRows = force || rowsSent !== S.rows;
    const body = {
      name: S.settings.studyInfo.name || (S.dataset && S.dataset.name) || 'Study',
      source: S.dataset && S.dataset.source,
      visible: S.filtered.map((r) => r.id),
      baseCount: S.base.size,
      filters: filtersPayload(),
      idFilter: S.idFilter ? S.idFilter.label : null,
      objectives: S.objectives,
      scores: S.ai.scores,
      selected: S.selected,
      settings: { dimMark: S.settings.dimMark }
    };
    if (withRows) {
      body.dims = dimsPayload();
      body.rows = S.rows.map((r) => ({ id: r.id, title: r.title, values: r.values, img: r.imgs.map((i) => i.src), model: r.model }));
    }
    try {
      await fetch(cfg.url + '/state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (withRows) rowsSent = S.rows;
    } catch (e) { /* the stream's error handler deals with reconnects */ }
  }
  const pushSoon = debounce(() => pushState(false), 250);

  /* ---------------- commands from the server ---------------- */
  const commands = {
    hello() { return {}; },
    async load_url({ url, name }) {
      await DE.ui.loadUrl(url, name);
      await pushState(true);
      return { designs: S.rows.length };
    },
    set_filters({ filters, replace }) {
      if (replace) { S.brushes = {}; S.idFilter = null; }
      (filters || []).forEach((f) => {
        const d = DE.dim(f.dim); if (!d) return;
        if (!d.numeric) { S.brushes[d.key] = (f.values || []).map(String); return; }
        const dom = d.domain;
        if (Array.isArray(f.values) && f.values.length) { const v = f.values.map(Number); S.brushes[d.key] = [Math.min(...v), Math.max(...v)]; }
        else S.brushes[d.key] = [f.min == null ? dom[0] : +f.min, f.max == null ? dom[1] : +f.max];
      });
      DE.refilter(); DE.charts.renderPC();
      return { shown: S.filtered.length, total: S.base.size };
    },
    clear_filters() {
      S.brushes = {}; S.idFilter = null;
      DE.refilter(); DE.charts.renderPC();
      return { shown: S.filtered.length, total: S.base.size };
    },
    highlight({ ids, label }) {
      const set = new Set((ids || []).filter((id) => S.byId.has(id)));
      if (!set.size) throw new Error('None of those design IDs exist.');
      S.idFilter = { label: `${label || 'MCP picks'} (${set.size})`, ids: set };
      DE.refilter();
      return { shown: S.filtered.length };
    },
    open_design({ id, view }) {
      if (!S.byId.has(id)) throw new Error('No such design.');
      DE.select(id);
      if (view === '3d') setTimeout(() => { const b = document.querySelector('[data-media="3d"]'); if (b && !b.closest('[hidden]')) b.click(); }, 50);
      return {};
    },
    apply_scores({ scores }) {
      const clean = {};
      Object.entries(scores || {}).forEach(([k, v]) => { if (S.byId.has(+k)) clean[+k] = v; });
      S.ai = { scores: clean, top: Object.entries(clean).sort((a, b) => b[1] - a[1]).map(([k]) => +k) };
      S.sort = { key: '__ai', dir: 'desc' };
      DE.ui.refresh();
      return { count: Object.keys(clean).length };
    },
    set_goals({ objectives, replace }) {
      if (replace) Object.keys(S.objectives).forEach((k) => { S.objectives[k] = { ...S.objectives[k], dir: null }; });
      (objectives || []).forEach((o) => { if (DE.dim(o.dim)) S.objectives[o.dim] = { dir: o.dir, w: o.w || 1 }; });
      store.set(S.objKey, S.objectives);
      DE.ui.refresh();
      return {};
    },
    color_by({ dim }) { DE.setColorBy(dim); return {}; }
  };

  async function onMessage(ev) {
    let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    const fn = commands[msg.cmd];
    if (msg.cmd === 'hello') return;
    let reply;
    try {
      if (!fn) throw new Error('Unknown command ' + msg.cmd);
      if (msg.cmd !== 'load_url' && !S.rows.length) throw new Error('No study is loaded in the page.');
      reply = { id: msg.id, ok: true, result: await fn(msg.args || {}) };
      DE.toast(`MCP · ${msg.cmd.replace(/_/g, ' ')}`, 1800);
    } catch (e) { reply = { id: msg.id, ok: false, error: e.message || String(e) }; }
    fetch(cfg.url + '/reply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(reply) }).catch(() => {});
    pushSoon();
  }

  /* ---------------- connection ---------------- */
  function connect(manual) {
    clearTimeout(retry);
    if (es) { es.close(); es = null; }
    setStatus('connecting');
    fetch(cfg.url + '/health').then((r) => r.json()).then(() => {
      es = new EventSource(cfg.url + '/live');
      es.onopen = () => { connected = true; rowsSent = null; setStatus('live'); pushState(true); if (manual) DE.toast('Linked to the Paramorph MCP server.'); };
      es.onmessage = onMessage;
      es.onerror = () => {
        connected = false; setStatus('connecting');
        if (es && es.readyState === EventSource.CLOSED) { es = null; retry = setTimeout(() => cfg.enabled && connect(false), 5000); }
      };
    }).catch(() => {
      connected = false; setStatus('off');
      if (manual) DE.toast(`Can't reach the Paramorph MCP server at ${cfg.url}. Add it to your AI client with: npx -y github:siamplify/paramorph (see the README), start a chat, then try again.`, 8000);
      if (cfg.enabled) retry = setTimeout(() => cfg.enabled && connect(false), 15000);
    });
  }
  function disconnect() {
    clearTimeout(retry);
    if (es) es.close();
    es = null; connected = false; setStatus('off');
  }
  L.toggle = function () {
    cfg.enabled = !cfg.enabled; store.set(KEY, cfg);
    if (cfg.enabled) connect(true); else { disconnect(); DE.toast('MCP link off.'); }
  };

  ['dataset', 'filter', 'base', 'settings', 'rating'].forEach((ev) => DE.on(ev, () => pushSoon()));
  DE.on('dataset', () => { rowsSent = null; });
  DE.on('select', pushSoon);
  DE.on('goals', pushSoon);
  DE.on('scores', pushSoon);

  function init() {
    const q = new URLSearchParams(location.search);
    if (q.get('mcp')) { cfg.enabled = q.get('mcp') !== '0'; if (/^https?:/.test(q.get('mcp'))) cfg.url = q.get('mcp'); store.set(KEY, cfg); }
    const b = $('#btn-mcp');
    if (b) b.addEventListener('click', () => L.toggle());
    setStatus('off');
    if (cfg.enabled) connect(false);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})(window.DE);
