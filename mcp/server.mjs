#!/usr/bin/env node
/* ==========================================================================
   Paramorph MCP server
   Gives any MCP client (OpenCode, Claude Code, Claude Desktop, Cursor, Zed…)
   tools to read, analyse and drive a Paramorph design study.

   • Transport: MCP over stdio (newline-delimited JSON-RPC 2.0). No dependencies.
   • Live link: an HTTP server on 127.0.0.1:8766 that the Paramorph web page
     connects to (⋯ MCP toggle). While connected, tools work on exactly what the
     page shows, and UI tools (filter, highlight, open design, apply scores…)
     update the page in real time. Without the page, tools work on studies
     opened from disk or a URL with `open_study`.

   Usage:  node mcp/server.mjs            (launched by your MCP client)
           node mcp/server.mjs --port 9000
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const VERSION = '1.0.0';
const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const PORT = +(arg('port', process.env.PARAMORPH_MCP_PORT || 8766));
const ORIGINS = (process.env.PARAMORPH_ORIGINS || 'http://localhost:*,http://127.0.0.1:*,https://*.github.io,null').split(',');
const log = (...a) => process.stderr.write('[paramorph-mcp] ' + a.join(' ') + '\n');

/* ============================== CSV + study model ============================== */
function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const clean = rows.filter((r) => r.some((x) => x.trim() !== ''));
  const header = clean.shift() || [];
  return { header, records: clean.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? '']))) };
}

const toNum = (v) => { const s = String(v ?? '').trim(); if (!s) return NaN; const n = Number(s); return isFinite(n) ? n : NaN; };
const label = (id) => 'D-' + String(id).padStart(4, '0');
const parseId = (s) => { const m = String(s).match(/(\d+)/); return m ? +m[1] : NaN; };

function buildStudy({ text, name, base, settings }) {
  const { header, records } = parseCSV(text);
  if (!records.length) throw new Error('The CSV has no rows.');
  const cols = header.map((h) => {
    const t = h.trim(), up = t.toUpperCase();
    if (up.startsWith('IN:')) return { h, kind: 'in', key: t.slice(3).trim() };
    if (up.startsWith('OUT:')) return { h, kind: 'out', key: t.slice(4).trim() };
    if (up.startsWith('IMG')) return { h, kind: 'img', key: t };
    if (up.startsWith('THREED')) return { h, kind: 'threeD', key: t };
    if (up === 'RATING') return { h, kind: 'rating', key: 'Rating' };
    return { h, kind: 'other', key: t };
  });
  const dims = []; let titleCol = null;
  cols.forEach((c) => {
    if (c.kind === 'img' || c.kind === 'threeD') return;
    const vals = records.map((r) => r[c.h]);
    const nonEmpty = vals.filter((v) => String(v).trim() !== '');
    const numeric = nonEmpty.length > 0 && nonEmpty.filter((v) => !isNaN(toNum(v))).length / nonEmpty.length > 0.95;
    const uniques = [...new Set(nonEmpty.map((v) => (numeric ? toNum(v) : String(v))))].sort((a, b) => (numeric ? a - b : String(a).localeCompare(String(b))));
    if (!numeric && c.kind === 'other' && uniques.length > Math.max(24, records.length * 0.5)) { titleCol = titleCol || c; return; }
    dims.push({ key: c.key, h: c.h, kind: c.kind, numeric, uniques });
  });
  const imgCols = cols.filter((c) => c.kind === 'img'), modelCol = cols.find((c) => c.kind === 'threeD');
  const rows = records.map((r, i) => ({
    id: i + 1,
    title: titleCol ? r[titleCol.h] : '',
    values: Object.fromEntries(dims.map((d) => [d.key, d.numeric ? toNum(r[d.h]) : String(r[d.h] ?? '')])),
    img: imgCols.map((c) => r[c.h]).filter((v) => v && v !== '0'),
    model: modelCol ? r[modelCol.h] : ''
  }));
  dims.forEach((d) => { if (d.numeric) { const v = rows.map((r) => r.values[d.key]).filter(isFinite); d.min = Math.min(...v); d.max = Math.max(...v); } });
  return { name, base, settings: settings || {}, dims, rows, filters: {}, idFilter: null, objectives: (settings && settings.objectives) || {}, scores: {}, selected: null, origin: 'server' };
}

async function loadFromPath(p) {
  let abs = path.resolve(p.replace(/^~(?=$|[\\/])/, process.env.HOME || process.env.USERPROFILE || '~'));
  if (!fs.existsSync(abs)) throw new Error(`Path not found: ${abs}`);
  let csv = abs;
  if (fs.statSync(abs).isDirectory()) {
    const list = fs.readdirSync(abs);
    const pick = list.find((f) => f.toLowerCase() === 'data.csv') || list.find((f) => /\.csv$/i.test(f));
    if (!pick) throw new Error(`No CSV file in ${abs}`);
    csv = path.join(abs, pick);
  }
  const dir = path.dirname(csv);
  let settings = null;
  const sf = fs.readdirSync(dir).find((f) => /^setting.*\.json$/i.test(f));
  if (sf) { try { settings = JSON.parse(fs.readFileSync(path.join(dir, sf), 'utf8')); } catch (e) {} }
  const name = (settings && settings.studyInfo && settings.studyInfo.name) || path.basename(dir);
  const study = buildStudy({ text: fs.readFileSync(csv, 'utf8'), name, base: { type: 'dir', dir, csv }, settings });
  return study;
}

async function loadFromUrl(u) {
  let url = u.trim();
  const gh = url.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(tree|blob)\/([^/]+)\/?(.*)$/i);
  if (gh) url = `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${gh[4]}/${gh[5]}`;
  const csvUrl = /\.csv(\?.*)?$/i.test(url) ? url : url.replace(/\/?$/, '/') + 'data.csv';
  const baseUrl = csvUrl.replace(/[^/]*(\?.*)?$/, '');
  const get = (u) => fetch(u, { signal: AbortSignal.timeout(20000) }).catch((e) => { throw new Error(`Could not download ${u} (${e.name === 'TimeoutError' ? 'timed out after 20 s' : e.message}). Check the URL and your internet connection, or open the study from a folder instead.`); });
  const res = await get(csvUrl); if (!res.ok) throw new Error(`HTTP ${res.status} for ${csvUrl}`);
  let settings = null;
  try { const s = await get(baseUrl + 'settings.json'); if (s.ok) settings = await s.json(); } catch (e) {}
  const name = (settings && settings.studyInfo && settings.studyInfo.name) || decodeURIComponent(baseUrl.split('/').filter(Boolean).pop() || 'study');
  return buildStudy({ text: await res.text(), name, base: { type: 'url', url: baseUrl, csv: csvUrl, original: u }, settings });
}

/* ============================== analysis ============================== */
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN; };
const sig = (v, n = 4) => (typeof v === 'number' && isFinite(v) ? +v.toPrecision(n) : v);
function pearson(xs, ys) {
  const n = xs.length; if (n < 3) return NaN;
  const mx = mean(xs), my = mean(ys); let a = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; a += dx * dy; b += dx * dx; c += dy * dy; }
  return b && c ? a / Math.sqrt(b * c) : NaN;
}

function findDim(study, name) {
  if (!name) return null;
  const norm = (s) => String(s).toLowerCase().replace(/^(in|out):/, '').replace(/[\s_\-[\]()]/g, '');
  const n = norm(name);
  const exact = study.dims.find((d) => d.key === name) || study.dims.find((d) => norm(d.key) === n);
  if (exact) return exact;
  const starts = study.dims.filter((d) => norm(d.key).startsWith(n));
  if (starts.length === 1) return starts[0];
  const has = study.dims.filter((d) => norm(d.key).includes(n));
  if (has.length === 1) return has[0];
  return starts[0] || null;
}
function needDim(study, name) {
  const d = findDim(study, name);
  if (!d) throw new Error(`Unknown dimension "${name}". Available: ${study.dims.map((x) => x.key).join(', ')}`);
  return d;
}

// filters: [{dim, min?, max?, values?}]
function normFilters(study, filters = []) {
  return (filters || []).map((f) => {
    const d = needDim(study, f.dim);
    if (d.numeric) {
      if (Array.isArray(f.values) && f.values.length) return { d, values: f.values.map(Number) };
      return { d, min: f.min ?? -Infinity, max: f.max ?? Infinity };
    }
    return { d, values: (f.values || []).map(String) };
  });
}
function applyFilters(rows, nf) {
  return rows.filter((r) => nf.every((f) => {
    const v = r.values[f.d.key];
    if (f.values) return f.d.numeric ? f.values.some((x) => Math.abs(x - v) < 1e-9) : f.values.includes(v);
    return v >= f.min && v <= f.max;
  }));
}
// rows the page currently shows (its filters), optionally narrowed further
function scopeRows(study, { filters, scope = 'current' } = {}) {
  let rows = study.rows;
  if (scope !== 'all' && study.visible) rows = rows.filter((r) => study.visible.has(r.id));
  return applyFilters(rows, normFilters(study, filters));
}

function normObjectives(study, objectives) {
  let list = objectives;
  if (!list || !list.length) list = Object.entries(study.objectives || {}).filter(([, o]) => o && o.dir).map(([dim, o]) => ({ dim, goal: o.dir, weight: o.w }));
  return (list || []).map((o) => ({ d: needDim(study, o.dim), goal: (o.goal || o.dir) === 'max' ? 'max' : 'min', w: +(o.weight ?? o.w ?? 1) || 1 }))
    .filter((o) => o.d.numeric);
}
function pareto(rows, objs) {
  const val = (r, o) => (o.goal === 'max' ? -1 : 1) * r.values[o.d.key];
  const ok = rows.filter((r) => objs.every((o) => isFinite(r.values[o.d.key])));
  return ok.filter((a) => !ok.some((b) => b !== a && objs.every((o) => val(b, o) <= val(a, o)) && objs.some((o) => val(b, o) < val(a, o))));
}
function score(rows, objs) {
  const ext = Object.fromEntries(objs.map((o) => { const v = rows.map((r) => r.values[o.d.key]).filter(isFinite); return [o.d.key, [Math.min(...v), Math.max(...v)]]; }));
  const W = objs.reduce((s, o) => s + o.w, 0) || 1;
  const out = new Map();
  rows.forEach((r) => {
    let s = 0;
    for (const o of objs) { const [lo, hi] = ext[o.d.key], v = r.values[o.d.key]; if (!isFinite(v)) return; let n = hi === lo ? 1 : (v - lo) / (hi - lo); if (o.goal === 'min') n = 1 - n; s += n * o.w; }
    out.set(r.id, Math.round((s / W) * 100));
  });
  return out;
}
const rowOut = (study, r, fields) => {
  const keys = fields && fields.length ? fields.map((f) => needDim(study, f).key) : study.dims.map((d) => d.key);
  const o = { id: label(r.id) };
  if (r.title) o.name = r.title;
  keys.forEach((k) => { o[k] = sig(r.values[k]); });
  if (study.scores[r.id] != null) o['AI score'] = study.scores[r.id];
  return o;
};
const table = (objs) => {
  if (!objs.length) return '(no rows)';
  const cols = [...new Set(objs.flatMap((o) => Object.keys(o)))];
  return [cols.join(' | '), cols.map(() => '---').join(' | '), ...objs.map((o) => cols.map((c) => o[c] ?? '').join(' | '))].join('\n');
};

/* ============================== live link to the page ============================== */
const live = { clients: new Set(), pending: new Map(), seq: 0, uiStudy: null, lastSeen: 0 };
let diskStudy = null;
const served = new Map(); // token -> dir for studies opened from disk

function current() {
  const s = live.clients.size && live.uiStudy ? live.uiStudy : diskStudy;
  if (!s) throw new Error('No study is open. Either open Paramorph in your browser and turn on its MCP link (with a study loaded), or call open_study with a folder, CSV path or URL.');
  return s;
}
function uiCommand(cmd, args = {}, timeout = 15000) {
  if (!live.clients.size) return Promise.reject(new Error('The Paramorph page is not connected. Open Paramorph in your browser and click the "MCP" button in the top bar to link it.'));
  const id = ++live.seq;
  const msg = `data: ${JSON.stringify({ id, cmd, args })}\n\n`;
  live.clients.forEach((res) => res.write(msg));
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { live.pending.delete(id); reject(new Error(`The page did not answer "${cmd}" in time.`)); }, timeout);
    live.pending.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
  });
}
function originOk(o) {
  if (!o) return true;
  return ORIGINS.some((p) => new RegExp('^' + p.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$').test(o));
}
function cors(req, res) {
  const o = req.headers.origin;
  if (o && originOk(o)) res.setHeader('access-control-allow-origin', o);
  res.setHeader('access-control-allow-headers', 'content-type');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-private-network', 'true');
  res.setHeader('vary', 'origin');
}
function readBody(req) { return new Promise((ok, fail) => { let b = '', n = 0; req.on('data', (c) => { n += c.length; if (n > 50e6) { fail(new Error('too large')); req.destroy(); } else b += c; }); req.on('end', () => ok(b)); req.on('error', fail); }); }

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json', '.csv': 'text/csv; charset=utf-8' };

const httpServer = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.headers.origin && !originOk(req.headers.origin)) { res.writeHead(403); return res.end('origin not allowed'); }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, name: 'paramorph-mcp', version: VERSION, clients: live.clients.size })); }
    if (url.pathname === '/live' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ cmd: 'hello', args: { version: VERSION } })}\n\n`);
      live.clients.add(res);
      const ka = setInterval(() => res.write(': keep-alive\n\n'), 20000);
      req.on('close', () => { clearInterval(ka); live.clients.delete(res); log('page disconnected'); });
      log('page connected');
      return;
    }
    if (url.pathname === '/state' && req.method === 'POST') {
      const s = JSON.parse(await readBody(req));
      if (s.rows) {
        live.uiStudy = { name: s.name, base: { type: 'ui', source: s.source }, settings: s.settings || {}, dims: s.dims, rows: s.rows, origin: 'page' };
      }
      if (live.uiStudy) Object.assign(live.uiStudy, {
        visible: s.visible ? new Set(s.visible) : live.uiStudy.visible,
        filters: s.filters ?? live.uiStudy.filters, idFilter: s.idFilter ?? null, objectives: s.objectives ?? live.uiStudy.objectives,
        scores: s.scores ?? live.uiStudy.scores ?? {}, selected: s.selected ?? null, base_count: s.baseCount, name: s.name ?? live.uiStudy.name
      });
      live.lastSeen = Date.now();
      res.writeHead(204); return res.end();
    }
    if (url.pathname === '/reply' && req.method === 'POST') {
      const r = JSON.parse(await readBody(req));
      const p = live.pending.get(r.id);
      if (p) { live.pending.delete(r.id); r.ok ? p.resolve(r.result) : p.reject(new Error(r.error || 'page error')); }
      res.writeHead(204); return res.end();
    }
    const m = url.pathname.match(/^\/study\/([a-z0-9]+)\/(.+)$/i);
    if (m && req.method === 'GET') {
      const dir = served.get(m[1]);
      const file = dir && path.resolve(dir, decodeURIComponent(m[2]));
      if (!file || !file.startsWith(path.resolve(dir)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      return fs.createReadStream(file).pipe(res);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) { res.writeHead(500); res.end(String(e.message)); }
});
let liveOk = false;
httpServer.on('error', (e) => { log(e.code === 'EADDRINUSE' ? `port ${PORT} is in use — live link disabled for this instance (another Paramorph MCP server may already be running)` : e.message); });
httpServer.listen(PORT, '127.0.0.1', () => { liveOk = true; log(`live link on http://127.0.0.1:${PORT}`); });

/* ============================== tools ============================== */
const filterSchema = {
  type: 'array', description: 'Filters, combined with AND. Numeric: {dim, min, max} or {dim, values:[…]}. Text: {dim, values:[…]}.',
  items: { type: 'object', properties: { dim: { type: 'string' }, min: { type: 'number' }, max: { type: 'number' }, values: { type: 'array', items: {} } }, required: ['dim'] }
};
const objectiveSchema = {
  type: 'array', description: 'Goals. Omit to use the goals set in Paramorph / settings.json.',
  items: { type: 'object', properties: { dim: { type: 'string' }, goal: { type: 'string', enum: ['min', 'max'] }, weight: { type: 'number' } }, required: ['dim', 'goal'] }
};
const scopeSchema = { type: 'string', enum: ['current', 'all'], description: '"current" = designs the page currently shows (after its filters). "all" = every design.' };
const RO = { readOnlyHint: true, openWorldHint: false };

const TOOLS = [
  { name: 'get_study', title: 'Study overview', annotations: RO,
    description: 'Overview of the open study: name, where it comes from, number of designs, every input/result dimension with its range, current filters, goals, selected design. Call this first.',
    inputSchema: { type: 'object', properties: {} },
    run: () => {
      const s = current();
      const dims = s.dims.map((d) => ({ dim: d.key, kind: d.kind === 'in' ? 'input' : d.kind === 'out' ? 'result' : d.kind, ...(d.numeric ? { min: sig(d.min), max: sig(d.max), distinct: d.uniques.length } : { values: d.uniques.slice(0, 30) }) }));
      const vis = s.visible ? s.visible.size : s.rows.length;
      const goals = Object.entries(s.objectives || {}).filter(([, o]) => o && o.dir).map(([k, o]) => `${o.dir === 'min' ? 'minimise' : 'maximise'} ${k} (×${o.w ?? 1})`);
      const marks = Object.entries((s.settings && s.settings.dimMark) || {}).map(([k, m]) => `${k}: ${m.prefix ? m.prefix + ' ' : ''}${m.value}`);
      const text = [
        `# ${s.name || 'Study'}`,
        `Source: ${s.origin === 'page' ? 'the open Paramorph page (live)' : s.base.type === 'url' ? s.base.url : s.base.csv}`,
        `Designs: ${s.rows.length} total, ${vis} currently shown${s.idFilter ? ` (showing picks: ${s.idFilter})` : ''}`,
        s.selected ? `Open design: ${label(s.selected)}` : '',
        goals.length ? `Goals: ${goals.join('; ')}` : 'Goals: none set',
        marks.length ? `Targets: ${marks.join('; ')}` : '',
        `Live page linked: ${live.clients.size ? 'yes' : 'no'}`,
        '', '## Dimensions', table(dims)
      ].filter((x) => x !== '').join('\n');
      return { text, structured: { name: s.name, designs: s.rows.length, shown: vis, dimensions: dims, goals: s.objectives, live: !!live.clients.size } };
    } },

  { name: 'query_designs', title: 'Find designs', annotations: RO,
    description: 'List designs matching filters, sorted and limited. Returns a table with design IDs (D-0001…) and values.',
    inputSchema: { type: 'object', properties: { filters: filterSchema, scope: scopeSchema, sort_by: { type: 'string', description: 'Dimension to sort by' }, order: { type: 'string', enum: ['asc', 'desc'] }, limit: { type: 'number', description: 'Max rows (default 25, max 500)' }, fields: { type: 'array', items: { type: 'string' }, description: 'Dimensions to include (default: all)' } } },
    run: (a) => {
      const s = current();
      let rows = scopeRows(s, a);
      if (a.sort_by) { const d = needDim(s, a.sort_by), dir = a.order === 'desc' ? -1 : 1; rows = [...rows].sort((x, y) => (d.numeric ? (x.values[d.key] - y.values[d.key]) : String(x.values[d.key]).localeCompare(String(y.values[d.key]))) * dir); }
      const lim = Math.min(500, a.limit || 25);
      const out = rows.slice(0, lim).map((r) => rowOut(s, r, a.fields));
      return { text: `${rows.length} matching design(s)${rows.length > lim ? `, showing ${lim}` : ''}.\n\n${table(out)}`, structured: { total: rows.length, designs: out } };
    } },

  { name: 'get_design', title: 'Design details', annotations: RO,
    description: 'Every input and result for one design, how it compares with the range of the study (percentile), and its image / 3D model links.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Design ID, e.g. "D-0012" or 12' } }, required: ['id'] },
    run: (a) => {
      const s = current(), id = parseId(a.id), r = s.rows.find((x) => x.id === id);
      if (!r) throw new Error(`No design ${a.id}. IDs run from D-0001 to ${label(s.rows.length)}.`);
      const lines = s.dims.map((d) => {
        const v = r.values[d.key];
        if (!d.numeric) return { dim: d.key, kind: d.kind, value: v };
        const all = s.rows.map((x) => x.values[d.key]).filter(isFinite);
        const pct = Math.round((all.filter((x) => x <= v).length / all.length) * 100);
        return { dim: d.key, kind: d.kind === 'in' ? 'input' : d.kind === 'out' ? 'result' : d.kind, value: sig(v), range: `${sig(d.min)} – ${sig(d.max)}`, percentile: pct };
      });
      const text = `# ${label(r.id)}${r.title ? ' · ' + r.title : ''}\n\n${table(lines)}\n\nImage: ${r.img.join(', ') || '—'}\n3D model: ${r.model || '—'}${s.scores[r.id] != null ? `\nAI score: ${s.scores[r.id]}` : ''}`;
      return { text, structured: { id: label(r.id), name: r.title, values: lines, images: r.img, model: r.model } };
    } },

  { name: 'compare_designs', title: 'Compare designs', annotations: RO,
    description: 'Side-by-side table of 2–12 designs, with the best value per numeric dimension marked when goals are set.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 2 } }, required: ['ids'] },
    run: (a) => {
      const s = current();
      const rows = a.ids.slice(0, 12).map((x) => { const r = s.rows.find((y) => y.id === parseId(x)); if (!r) throw new Error(`No design ${x}`); return r; });
      const goals = Object.fromEntries(normObjectives(s).map((o) => [o.d.key, o.goal]));
      const out = s.dims.map((d) => {
        const o = { dim: d.key };
        const vals = rows.map((r) => r.values[d.key]);
        const best = d.numeric && goals[d.key] ? (goals[d.key] === 'min' ? Math.min(...vals) : Math.max(...vals)) : null;
        rows.forEach((r) => { const v = r.values[d.key]; o[label(r.id)] = (d.numeric ? sig(v) : v) + (best != null && v === best ? ' ★' : ''); });
        return o;
      });
      return { text: table(out) + (Object.keys(goals).length ? '\n\n★ = best for that goal' : ''), structured: { comparison: out } };
    } },

  { name: 'summarize_study', title: 'Statistics & drivers', annotations: RO,
    description: 'Min/median/max of every dimension and the strongest input→result correlations (Pearson r), for the current or filtered designs.',
    inputSchema: { type: 'object', properties: { filters: filterSchema, scope: scopeSchema } },
    run: (a) => {
      const s = current(), rows = scopeRows(s, a);
      const num = s.dims.filter((d) => d.numeric && d.kind !== 'rating');
      const stats = num.map((d) => { const v = rows.map((r) => r.values[d.key]).filter(isFinite); return { dim: d.key, kind: d.kind, min: sig(Math.min(...v)), median: sig(median(v)), max: sig(Math.max(...v)), mean: sig(mean(v)) }; });
      const ins = num.filter((d) => d.kind === 'in'), outs = num.filter((d) => d.kind === 'out');
      const drivers = outs.map((o) => ({ result: o.key, drivers: ins.map((i) => { const p = rows.filter((r) => isFinite(r.values[i.key]) && isFinite(r.values[o.key])); return { input: i.key, r: +pearson(p.map((x) => x.values[i.key]), p.map((x) => x.values[o.key])).toFixed(2) }; }).filter((x) => isFinite(x.r)).sort((x, y) => Math.abs(y.r) - Math.abs(x.r)).slice(0, 3) }));
      const text = `${rows.length} designs.\n\n## Ranges\n${table(stats)}\n\n## Strongest drivers (Pearson r)\n` + drivers.map((d) => `- ${d.result} ← ${d.drivers.map((x) => `${x.input} (${x.r > 0 ? '+' : ''}${x.r})`).join(', ')}`).join('\n');
      return { text, structured: { count: rows.length, stats, drivers } };
    } },

  { name: 'pareto_front', title: 'Pareto front', annotations: RO,
    description: 'Non-dominated designs for two or more goals (e.g. minimise cost, maximise daylight).',
    inputSchema: { type: 'object', properties: { objectives: objectiveSchema, filters: filterSchema, scope: scopeSchema, limit: { type: 'number' } } },
    run: (a) => {
      const s = current(), objs = normObjectives(s, a.objectives);
      if (objs.length < 1) throw new Error('Give at least one goal, e.g. objectives: [{dim:"Cost", goal:"min"}, {dim:"Daylight", goal:"max"}].');
      const rows = scopeRows(s, a), front = pareto(rows, objs);
      const out = front.slice(0, Math.min(200, a.limit || 50)).map((r) => rowOut(s, r, objs.map((o) => o.d.key)));
      return { text: `Pareto front: ${front.length} of ${rows.length} designs (${objs.map((o) => `${o.goal} ${o.d.key}`).join(', ')}).\n\n${table(out)}`, structured: { count: front.length, designs: out } };
    } },

  { name: 'rank_designs', title: 'Rank by goals', annotations: RO,
    description: 'Weighted 0–100 score from goals (best = 100), highest first. Uses the page / settings goals if none are given.',
    inputSchema: { type: 'object', properties: { objectives: objectiveSchema, filters: filterSchema, scope: scopeSchema, limit: { type: 'number' } } },
    run: (a) => {
      const s = current(), objs = normObjectives(s, a.objectives);
      if (!objs.length) throw new Error('No goals set. Pass objectives, or set goals in Paramorph (AI Evaluate → Goals).');
      const rows = scopeRows(s, a), sc = score(rows, objs);
      const ranked = rows.filter((r) => sc.has(r.id)).sort((x, y) => sc.get(y.id) - sc.get(x.id)).slice(0, Math.min(200, a.limit || 15));
      const out = ranked.map((r) => ({ ...rowOut(s, r, objs.map((o) => o.d.key)), score: sc.get(r.id) }));
      return { text: `Ranked ${rows.length} designs by ${objs.map((o) => `${o.goal} ${o.d.key}${o.w !== 1 ? ' ×' + o.w : ''}`).join(', ')}.\n\n${table(out)}`, structured: { designs: out } };
    } },

  { name: 'open_study', title: 'Open a study', annotations: { readOnlyHint: false, openWorldHint: true },
    description: 'Open a study from a folder or CSV path on this computer, or from a URL / GitHub folder. If the Paramorph page is linked it opens there too (with images and 3D models).',
    inputSchema: { type: 'object', properties: { source: { type: 'string', description: 'Folder path, CSV path, http(s) URL or github.com/…/tree/… link' } }, required: ['source'] },
    run: async (a) => {
      const isUrl = /^https?:\/\//i.test(a.source);
      const s = isUrl ? await loadFromUrl(a.source) : await loadFromPath(a.source);
      diskStudy = s;
      let uiUrl = isUrl ? s.base.original : null;
      if (!isUrl && liveOk) {
        const token = Math.random().toString(36).slice(2, 10);
        served.set(token, s.base.dir);
        uiUrl = `http://127.0.0.1:${PORT}/study/${token}/${encodeURIComponent(path.basename(s.base.csv))}`;
      }
      let shown = 'The Paramorph page is not linked, so the study is only open here.';
      if (live.clients.size && uiUrl) {
        try { await uiCommand('load_url', { url: uiUrl, name: s.name }, 30000); shown = 'Also opened in the linked Paramorph page.'; live.uiStudy = null; await new Promise((r) => setTimeout(r, 800)); }
        catch (e) { shown = 'Could not open it in the page: ' + e.message; }
      }
      return { text: `Opened "${s.name}": ${s.rows.length} designs, ${s.dims.filter((d) => d.kind === 'in').length} inputs, ${s.dims.filter((d) => d.kind === 'out').length} results. ${shown}`, structured: { name: s.name, designs: s.rows.length } };
    } },

  // ---- live UI tools ----
  { name: 'set_filters', title: 'Filter the page', annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Set range/value filters in the linked Paramorph page (sliders and chart move). replace=true clears other filters first.',
    inputSchema: { type: 'object', properties: { filters: filterSchema, replace: { type: 'boolean' } }, required: ['filters'] },
    run: async (a) => {
      const s = current();
      const f = normFilters(s, a.filters).map((x) => ({ dim: x.d.key, ...(x.values ? { values: x.values } : { min: x.min === -Infinity ? null : x.min, max: x.max === Infinity ? null : x.max }) }));
      const r = await uiCommand('set_filters', { filters: f, replace: !!a.replace });
      return { text: `Filters applied. ${r.shown} of ${r.total} designs now shown.`, structured: r };
    } },
  { name: 'clear_filters', title: 'Clear filters', annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Remove all filters and AI picks in the linked page.', inputSchema: { type: 'object', properties: {} },
    run: async () => { const r = await uiCommand('clear_filters'); return { text: `Cleared. ${r.shown} designs shown.`, structured: r }; } },
  { name: 'highlight_designs', title: 'Show picks', annotations: { readOnlyHint: false, openWorldHint: false },
    description: 'Show only these designs in the linked page (as "AI picks"), e.g. a shortlist or the Pareto front.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } }, label: { type: 'string' } }, required: ['ids'] },
    run: async (a) => { const r = await uiCommand('highlight', { ids: a.ids.map(parseId).filter(isFinite), label: a.label || 'MCP picks' }); return { text: `Showing ${r.shown} picked design(s) in the page.`, structured: r }; } },
  { name: 'open_design', title: 'Open a design', annotations: { readOnlyHint: false, openWorldHint: false },
    description: 'Open one design in the page’s detail panel (image, 3D model, all values).',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, view: { type: 'string', enum: ['image', '3d'] } }, required: ['id'] },
    run: async (a) => { await uiCommand('open_design', { id: parseId(a.id), view: a.view || 'image' }); return { text: `Opened ${label(parseId(a.id))} in the page.` }; } },
  { name: 'apply_scores', title: 'Apply scores', annotations: { readOnlyHint: false, openWorldHint: false },
    description: 'Attach your 0–100 scores to designs in the page (shown as an AI badge, sortable, exported with CSV).',
    inputSchema: { type: 'object', properties: { scores: { type: 'object', additionalProperties: { type: 'number' }, description: '{"D-0012": 87, …}' } }, required: ['scores'] },
    run: async (a) => {
      const sc = Object.fromEntries(Object.entries(a.scores).map(([k, v]) => [parseId(k), Math.round(+v)]).filter(([k, v]) => isFinite(k) && isFinite(v)));
      const r = await uiCommand('apply_scores', { scores: sc }); return { text: `Applied ${r.count} score(s); the gallery is now sorted by AI score.` };
    } },
  { name: 'set_goals', title: 'Set goals', annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Set which results should be minimised or maximised (and weights) in the page; used for ranking, Top designs and the Pareto front.',
    inputSchema: { type: 'object', properties: { objectives: objectiveSchema, replace: { type: 'boolean' } }, required: ['objectives'] },
    run: async (a) => {
      const s = current();
      const objs = normObjectives(s, a.objectives).map((o) => ({ dim: o.d.key, dir: o.goal, w: o.w }));
      await uiCommand('set_goals', { objectives: objs, replace: a.replace !== false });
      return { text: 'Goals set: ' + objs.map((o) => `${o.dir} ${o.dim}${o.w !== 1 ? ' ×' + o.w : ''}`).join(', ') };
    } },
  { name: 'color_by', title: 'Colour by', annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Colour the chart lines and dots by a dimension in the page.',
    inputSchema: { type: 'object', properties: { dim: { type: 'string' } }, required: ['dim'] },
    run: async (a) => { const d = needDim(current(), a.dim); await uiCommand('color_by', { dim: d.key }); return { text: `Coloured by ${d.key}.` }; } }
];

/* ============================== prompts + resources ============================== */
const PROMPTS = [
  { name: 'evaluate_study', title: 'Evaluate the open study', description: 'Rank the designs against goals, explain trade-offs and recommend one.',
    arguments: [{ name: 'brief', description: 'Context: site, climate, budget, priorities', required: false }],
    get: (a) => `Use the Paramorph tools to evaluate the open design study.\n1. Call get_study.\n2. If no goals are set, infer sensible ones from the result names and tell me which you chose (you may call set_goals).\n3. Use summarize_study, pareto_front and rank_designs.\n4. Recommend a shortlist of 3–5 designs with reasons and trade-offs, quoting real values and design IDs.\n5. Call highlight_designs with the shortlist and apply_scores with a 0–100 score for each, so I can see them in Paramorph.\n${a && a.brief ? `\nBrief: ${a.brief}` : ''}` },
  { name: 'explain_drivers', title: 'Explain what drives the results', description: 'Which inputs drive each result, and by how much.', arguments: [],
    get: () => 'Use get_study and summarize_study to explain which inputs drive each result in the open Paramorph study, with direction and rough size. Then suggest 3 parameter combinations worth testing next.' }
];

/* ============================== MCP JSON-RPC over stdio ============================== */
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const ok = (id, result) => send({ jsonrpc: '2.0', id, result });
const err = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(m) {
  const { id, method, params = {} } = m;
  const isReq = id !== undefined && id !== null;
  try {
    switch (method) {
      case 'initialize':
        return ok(id, {
          protocolVersion: params.protocolVersion || '2025-06-18',
          capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false } },
          serverInfo: { name: 'paramorph', title: 'Paramorph', version: VERSION },
          instructions: 'Paramorph exposes a parametric design study (many design options, each with inputs "in:" and results "out:"). Start with get_study. Refer to designs by ID (D-0001). Read-only analysis tools work on the study shown in the linked Paramorph page, or on one opened with open_study. UI tools (set_filters, highlight_designs, open_design, apply_scores, set_goals, color_by) change what the user sees in the page — use them to show your findings.'
        });
      case 'notifications/initialized': case 'notifications/cancelled': return;
      case 'ping': return ok(id, {});
      case 'tools/list': return ok(id, { tools: TOOLS.map(({ run, ...t }) => t) });
      case 'tools/call': {
        const t = TOOLS.find((x) => x.name === params.name);
        if (!t) return err(id, -32602, `Unknown tool: ${params.name}`);
        try {
          const r = await t.run(params.arguments || {});
          return ok(id, { content: [{ type: 'text', text: r.text }], ...(r.structured ? { structuredContent: r.structured } : {}) });
        } catch (e) {
          return ok(id, { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true });
        }
      }
      case 'prompts/list': return ok(id, { prompts: PROMPTS.map(({ get, ...p }) => p) });
      case 'prompts/get': {
        const p = PROMPTS.find((x) => x.name === params.name);
        if (!p) return err(id, -32602, `Unknown prompt: ${params.name}`);
        return ok(id, { description: p.description, messages: [{ role: 'user', content: { type: 'text', text: p.get(params.arguments || {}) } }] });
      }
      case 'resources/list': {
        let list = [];
        try { const s = current(); list = [{ uri: 'paramorph://study/current.csv', name: `${s.name} (CSV)`, mimeType: 'text/csv', description: `${s.rows.length} designs` }]; } catch (e) {}
        return ok(id, { resources: list });
      }
      case 'resources/read': {
        if (params.uri !== 'paramorph://study/current.csv') return err(id, -32602, 'Unknown resource');
        const s = current();
        const head = ['id', ...s.dims.map((d) => (d.kind === 'in' ? 'in:' : d.kind === 'out' ? 'out:' : '') + d.key)];
        const csv = [head.join(','), ...s.rows.map((r) => [label(r.id), ...s.dims.map((d) => JSON.stringify(sig(r.values[d.key]) ?? ''))].join(','))].join('\n');
        return ok(id, { contents: [{ uri: params.uri, mimeType: 'text/csv', text: csv }] });
      }
      default:
        if (isReq) return err(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    if (isReq) err(id, -32603, e.message);
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let m; try { m = JSON.parse(line); } catch (e) { return err(null, -32700, 'Parse error'); }
  if (Array.isArray(m)) m.forEach(handle); else handle(m);
});
rl.on('close', () => { log('stdin closed, exiting'); process.exit(0); });
log(`Paramorph MCP ${VERSION} ready (stdio)`);
