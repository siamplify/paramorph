/* ==========================================================================
   Paramorph — core: state, data parsing, loading, filtering
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (global) {
  'use strict';

  const DE = global.DE = global.DE || {};

  /* ---------------- tiny utils ---------------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  const fmt = (v) => {
    if (v == null || v === '' || (typeof v === 'number' && !isFinite(v))) return '—';
    if (typeof v !== 'number') return String(v);
    const a = Math.abs(v);
    if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(2);
    if (Number.isInteger(v)) return v.toLocaleString('en-US');
    if (a >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 0 });
    if (a >= 100) return v.toFixed(1);
    if (a >= 1) return v.toFixed(2).replace(/\.?0+$/, '');
    return v.toPrecision(3).replace(/\.?0+$/, '');
  };
  const sig = (v, n = 4) => (typeof v === 'number' && isFinite(v)) ? +v.toPrecision(n) : v;
  const debounce = (fn, ms = 120) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const designLabel = (id) => 'D-' + String(id).padStart(4, '0');

  DE.util = { $, $$, esc, store, fmt, sig, debounce, designLabel };

  /* ---------------- event bus ---------------- */
  const handlers = {};
  DE.on = (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); };
  DE.emit = (ev, payload) => { (handlers[ev] || []).forEach((fn) => { try { fn(payload); } catch (e) { console.error(ev, e); } }); };

  /* ---------------- state ---------------- */
  const blankSettings = () => ({ studyInfo: { name: '', date: '' }, dimScales: {}, dimTicks: {}, dimMark: {} });

  DE.state = {
    dataset: null,      // { name, baseUrl, files: Map, source }
    rows: [],           // [{ id, values:{}, imgs:[], model, raw }]
    dims: [],           // [{ key, label, kind:'in'|'out'|'other'|'rating', numeric, domain, uniques }]
    order: [],          // visible axis order (keys)
    hidden: new Set(),
    base: null,         // Set of ids currently in play (after keep/exclude)
    history: [],
    brushes: {},        // key -> [lo, hi] (numeric) or array of values (categorical)
    chips: {},          // key -> Set(values)
    idFilter: null,     // { label, ids:Set }
    filtered: [],       // rows passing everything
    colorBy: null,
    sort: { key: null, dir: 'desc' },
    selected: null,     // id
    hover: null,        // id
    settings: blankSettings(),
    objectives: {},     // key -> { dir:'min'|'max'|null, w:number }
    ai: { scores: {}, top: [] },
    ratings: {}
  };

  /* ---------------- CSV parsing ---------------- */
  function classify(header) {
    const h = header.trim();
    const up = h.toUpperCase();
    if (up.startsWith('IN:')) return { kind: 'in', label: h.slice(3).trim() };
    if (up.startsWith('OUT:')) return { kind: 'out', label: h.slice(4).trim() };
    if (up.startsWith('IMG')) return { kind: 'img', label: h };
    if (up.startsWith('THREED')) return { kind: 'threeD', label: h };
    if (up === 'RATING') return { kind: 'rating', label: 'Rating' };
    return { kind: 'other', label: h };
  }

  function toNum(v) {
    if (v == null) return NaN;
    const s = String(v).trim();
    if (s === '') return NaN;
    const n = Number(s);
    return isFinite(n) ? n : NaN;
  }

  DE.parseCSV = function (text, meta = {}) {
    const raw = d3.csvParse(text.replace(/^﻿/, ''));
    if (!raw.length) throw new Error('The CSV file has no rows.');
    const headers = raw.columns;
    const cols = headers.map((h) => ({ header: h, ...classify(h) }));

    // de-duplicate labels (e.g. in:Height and out:Height)
    const seen = {};
    cols.forEach((c) => {
      if (c.kind === 'img' || c.kind === 'threeD') return;
      if (seen[c.label]) c.label = c.label + ' (' + c.kind + ')';
      seen[c.label] = true;
    });

    const dims = [];
    let titleCol = null;
    cols.forEach((c) => {
      if (c.kind === 'img' || c.kind === 'threeD') return;
      const vals = raw.map((r) => r[c.header]);
      const nums = vals.map(toNum);
      const numericCount = nums.filter((n) => !isNaN(n)).length;
      const nonEmpty = vals.filter((v) => v != null && String(v).trim() !== '').length;
      const numeric = nonEmpty > 0 && numericCount / nonEmpty > 0.95;
      const uniques = Array.from(new Set(vals.filter((v) => v != null && String(v).trim() !== '')));
      // A non-numeric "other" column with mostly unique values is a label, not a dimension.
      if (!numeric && c.kind === 'other' && uniques.length > Math.max(24, raw.length * 0.5)) {
        if (!titleCol) titleCol = c;
        return;
      }
      dims.push({ key: c.label, header: c.header, label: c.label, kind: c.kind, numeric, uniques: numeric ? uniques.map(Number).sort((a, b) => a - b) : uniques.sort() });
    });

    if (!dims.some((d) => d.kind === 'rating')) {
      dims.push({ key: 'Rating', header: null, label: 'Rating', kind: 'rating', numeric: true, uniques: [0, 1, 2, 3, 4, 5], synthetic: true });
    }

    const imgCols = cols.filter((c) => c.kind === 'img');
    const modelCol = cols.find((c) => c.kind === 'threeD');

    const rows = raw.map((r, i) => {
      const values = {};
      dims.forEach((d) => {
        if (d.synthetic) { values[d.key] = 0; return; }
        const v = r[d.header];
        values[d.key] = d.numeric ? toNum(v) : (v == null ? '' : String(v));
      });
      return {
        id: i + 1,
        title: titleCol ? r[titleCol.header] : '',
        values,
        imgs: imgCols.map((c) => ({ name: c.label, src: (r[c.header] || '').trim() })).filter((x) => x.src && x.src !== '0'),
        model: modelCol ? (r[modelCol.header] || '').trim() : '',
        raw: r
      };
    });

    dims.forEach((d) => {
      if (d.numeric) {
        const ext = d3.extent(rows, (r) => r.values[d.key]);
        d.domain = ext[0] === ext[1] ? [ext[0] - 1, ext[1] + 1] : ext;
        if (d.kind === 'rating') d.domain = [0, 5];
      } else {
        d.domain = d.uniques;
      }
    });

    return { rows, dims, columns: headers, titleCol: titleCol ? titleCol.header : null, hasImages: imgCols.length > 0, hasModels: !!modelCol, ...meta };
  };

  /* ---------------- path resolution ---------------- */
  // Resolves an image / model / settings path relative to where the dataset came from.
  DE.resolve = function (p) {
    if (!p) return '';
    if (/^(https?:|data:|blob:)/i.test(p)) return p;
    const ds = DE.state.dataset;
    if (!ds) return p;
    if (ds.files) {
      const name = p.split(/[\\/]/).pop();
      const hit = ds.files.get(p) || ds.files.get(name) || ds.files.get(name.toLowerCase());
      if (hit) return hit;
    }
    if (ds.drive && ds.drive.files[p]) return ds.drive.files[p];
    if (ds.baseUrl) {
      try { return new URL(p, ds.baseUrl).href; } catch (e) { return ds.baseUrl + p; }
    }
    return p;
  };

  /* ---------------- loaders ---------------- */
  DE.normalizeUrl = function (input) {
    let u = input.trim();
    if (!u) throw new Error('Please enter a URL.');
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    // github.com/user/repo/tree/branch/path  ->  raw.githubusercontent.com/user/repo/branch/path/
    const gh = u.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(tree|blob)\/([^/]+)\/?(.*)$/i);
    if (gh) u = `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${gh[4]}/${gh[5]}`;
    const isCsv = /\.csv(\?.*)?$/i.test(u);
    if (!isCsv && !u.endsWith('/')) u += '/';
    const csvUrl = isCsv ? u : u + 'data.csv';
    const baseUrl = csvUrl.replace(/[^/]*(\?.*)?$/, '');
    return { csvUrl, baseUrl, original: input.trim() };
  };

  async function fetchText(url) {
    let res;
    try { res = await fetch(url, { mode: 'cors' }); }
    catch (e) { throw new Error('Could not reach ' + url + '. The server may block cross-origin requests.'); }
    if (!res.ok) throw new Error('Request failed (' + res.status + ') for ' + url);
    return res.text();
  }
  DE.fetchText = fetchText;

  DE.loadFromUrl = async function (input, opts = {}) {
    const { csvUrl, baseUrl, original } = DE.normalizeUrl(input);
    let text = await fetchText(csvUrl);
    if (opts.rewrite) text = text.split(opts.rewrite[0]).join(opts.rewrite[1]);
    const name = opts.name || decodeURIComponent(csvUrl.split('/').filter(Boolean).slice(-2).join(' / ').replace(/\.csv$/i, ''));
    const parsed = DE.parseCSV(text);
    DE.setDataset(parsed, { name, baseUrl, source: { type: 'url', url: original } });
    let settings = null;
    const settingsUrl = opts.settingsUrl || baseUrl + 'settings.json';
    try { settings = JSON.parse(await fetchText(settingsUrl)); } catch (e) { /* optional */ }
    if (settings) DE.applySettings(settings);
  };

  const isRelative = (p) => p && !/^(https?:|data:|blob:)/i.test(p);

  DE.loadFromFile = async function (file) {
    const text = await file.text();
    const parsed = DE.parseCSV(text);
    // A single CSV picked from disk can't reach the images / models next to it.
    const missingAssets = parsed.rows.some((r) => r.imgs.some((im) => isRelative(im.src)) || isRelative(r.model));
    DE.setDataset(parsed, { name: file.name.replace(/\.csv$/i, ''), source: { type: 'file' }, missingAssets });
  };

  // Accepts a FileList from <input webkitdirectory> or [{file, path}] from drag & drop.
  DE.loadFromFolder = async function (list) {
    const items = Array.from(list).map((f) => (f.file ? f : { file: f, path: f.webkitRelativePath || f.name }))
      .map((it) => ({ ...it, path: it.path.replace(/\\/g, '/').replace(/^\/+/, '') }));
    const depth = (p) => p.split('/').length;
    const csvs = items.filter((it) => /\.csv$/i.test(it.file.name))
      .sort((a, b) => (b.file.name.toLowerCase() === 'data.csv') - (a.file.name.toLowerCase() === 'data.csv') || depth(a.path) - depth(b.path));
    if (!csvs.length) throw new Error('No CSV file found in that folder.');
    const csv = csvs[0];
    const dir = csv.path.split('/').slice(0, -1).join('/');
    const map = new Map();
    items.forEach((it) => {
      const url = URL.createObjectURL(it.file);
      map.set(it.path, url);
      if (dir && it.path.startsWith(dir + '/')) map.set(it.path.slice(dir.length + 1), url);
      if (!map.has(it.file.name)) map.set(it.file.name, url);
      if (!map.has(it.file.name.toLowerCase())) map.set(it.file.name.toLowerCase(), url);
    });
    const settings = items.filter((it) => /^setting.*\.json$/i.test(it.file.name)).sort((a, b) => (b.path.startsWith(dir) - a.path.startsWith(dir)) || depth(a.path) - depth(b.path))[0];
    const parsed = DE.parseCSV(await csv.file.text());
    const name = (dir.split('/').pop() || csv.file.name.replace(/\.csv$/i, '')).replace(/[-_]+/g, ' ');
    DE.setDataset(parsed, { name, files: map, source: { type: 'folder' } });
    if (settings) { try { DE.applySettings(JSON.parse(await settings.file.text())); } catch (e) { console.warn(e); } }
  };

  // Read a dropped folder (DataTransferItemList) recursively.
  DE.readDroppedItems = async function (dtItems) {
    const out = [];
    const walk = (entry, prefix) => new Promise((resolve) => {
      if (entry.isFile) entry.file((f) => { out.push({ file: f, path: prefix + f.name }); resolve(); }, () => resolve());
      else if (entry.isDirectory) {
        const reader = entry.createReader(), all = [];
        const next = () => reader.readEntries(async (batch) => {
          if (!batch.length) { for (const e of all) await walk(e, prefix + entry.name + '/'); resolve(); }
          else { all.push(...batch); next(); }
        }, () => resolve());
        next();
      } else resolve();
    });
    const entries = Array.from(dtItems).map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    for (const e of entries) await walk(e, '');
    return out;
  };

  DE.loadFromDrive = async function (link, key) {
    if (!key) throw new Error('A Google API key with the Drive API enabled is required.');
    const m = link.match(/folders\/([\w-]+)/) || link.match(/id=([\w-]+)/);
    const folderId = m ? m[1] : link.split('/').pop().split('?')[0];
    const files = {};
    let csvId = null, settingsId = null, pageToken = '';
    do {
      const url = `https://www.googleapis.com/drive/v3/files?q=%27${folderId}%27+in+parents&fields=nextPageToken,files(id,name,mimeType)&pageSize=1000&key=${encodeURIComponent(key)}` + (pageToken ? '&pageToken=' + pageToken : '');
      const data = JSON.parse(await fetchText(url));
      (data.files || []).forEach((f) => {
        const media = `https://www.googleapis.com/drive/v3/files/${f.id}?alt=media&key=${encodeURIComponent(key)}`;
        if (f.mimeType && f.mimeType.startsWith('image')) files[f.name] = `https://drive.google.com/thumbnail?id=${f.id}&sz=w1000`;
        else files[f.name] = media;
        if (/\.csv$/i.test(f.name) && (!csvId || f.name === 'data.csv')) csvId = media;
        if (/^setting.*\.json$/i.test(f.name)) settingsId = media;
      });
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    if (!csvId) throw new Error('Could not find data.csv in that Drive folder.');
    const parsed = DE.parseCSV(await fetchText(csvId));
    DE.setDataset(parsed, { name: 'Google Drive study', drive: { files }, source: { type: 'drive', url: link } });
    if (settingsId) { try { DE.applySettings(JSON.parse(await fetchText(settingsId))); } catch (e) {} }
  };

  /* ---------------- dataset lifecycle ---------------- */
  DE.setDataset = function (parsed, meta) {
    const S = DE.state;
    if (S.dataset && S.dataset.files) S.dataset.files.forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) {} });
    S.dataset = { ...meta, columns: parsed.columns, titleCol: parsed.titleCol, hasImages: parsed.hasImages, hasModels: parsed.hasModels };
    S.rows = parsed.rows;
    S.byId = new Map(parsed.rows.map((r) => [r.id, r]));
    S.dims = parsed.dims;
    S.hidden = new Set();
    // Hide constant columns by default — they carry no information.
    S.dims.forEach((d) => { if (d.uniques.length <= 1 && d.kind !== 'rating') S.hidden.add(d.key); });
    S.order = S.dims.map((d) => d.key);
    S.base = new Set(S.rows.map((r) => r.id));
    S.history = [];
    S.brushes = {};
    S.chips = {};
    S.idFilter = null;
    S.selected = null;
    S.hover = null;
    S.settings = blankSettings();
    S.ai = { scores: {}, top: [] };

    // restore ratings saved for this dataset
    S.ratingKey = 'de.ratings.' + hash(meta.name + '|' + parsed.columns.join(',') + '|' + parsed.rows.length);
    const saved = store.get(S.ratingKey, {});
    S.rows.forEach((r) => { if (saved[r.id] != null) r.values.Rating = saved[r.id]; });

    const outs = S.dims.filter((d) => d.kind === 'out' && d.numeric);
    const firstOut = outs[0] || S.dims.find((d) => d.numeric && d.kind !== 'rating') || S.dims[0];
    S.colorBy = firstOut ? firstOut.key : null;
    S.sort = { key: firstOut ? firstOut.key : null, dir: 'desc' };

    // Objectives: remember per dataset, default to nothing set
    S.objKey = 'de.objectives.' + hash(parsed.columns.join(','));
    S.objectives = store.get(S.objKey, {});
    outs.forEach((d) => { if (!S.objectives[d.key]) S.objectives[d.key] = { dir: null, w: 1 }; });

    DE.refilter(false);
    DE.emit('dataset');
  };

  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

  DE.dim = (key) => DE.state.dims.find((d) => d.key === key);
  DE.visibleDims = () => DE.state.order.map(DE.dim).filter((d) => d && !DE.state.hidden.has(d.key));

  /* ---------------- filtering ---------------- */
  DE.passes = function (r) {
    const S = DE.state;
    if (!S.base.has(r.id)) return false;
    if (S.idFilter && !S.idFilter.ids.has(r.id)) return false;
    for (const k in S.brushes) {
      const b = S.brushes[k], v = r.values[k], d = DE.dim(k);
      if (!d) continue;
      if (d.numeric) { if (!(v >= b[0] && v <= b[1])) return false; }
      else if (!b.includes(v)) return false;
    }
    for (const k in S.chips) {
      const set = S.chips[k];
      if (set && set.size && !set.has(r.values[k])) return false;
    }
    return true;
  };

  DE.refilter = function (emit = true) {
    const S = DE.state;
    S.filtered = S.rows.filter(DE.passes);
    if (emit) DE.emit('filter');
  };

  DE.baseRows = () => DE.state.rows.filter((r) => DE.state.base.has(r.id));

  DE.keepFiltered = function () {
    const S = DE.state;
    S.history.push(new Set(S.base));
    S.base = new Set(S.filtered.map((r) => r.id));
    S.brushes = {}; S.chips = {}; S.idFilter = null;
    DE.refilter(); DE.emit('base');
  };
  DE.excludeFiltered = function () {
    const S = DE.state;
    if (S.filtered.length === S.base.size) return;
    S.history.push(new Set(S.base));
    const out = new Set(S.filtered.map((r) => r.id));
    S.base = new Set([...S.base].filter((id) => !out.has(id)));
    S.brushes = {}; S.chips = {}; S.idFilter = null;
    DE.refilter(); DE.emit('base');
  };
  DE.undo = function () {
    const S = DE.state;
    if (!S.history.length) return;
    S.base = S.history.pop();
    DE.refilter(); DE.emit('base');
  };
  DE.resetAll = function () {
    const S = DE.state;
    if (S.history.length) S.history.push(new Set(S.base));
    S.base = new Set(S.rows.map((r) => r.id));
    S.brushes = {}; S.chips = {}; S.idFilter = null;
    DE.refilter(); DE.emit('base');
  };

  /* ---------------- ratings ---------------- */
  DE.setRating = function (id, n) {
    const S = DE.state, r = S.byId.get(id);
    if (!r) return;
    r.values.Rating = n;
    const saved = store.get(S.ratingKey, {});
    saved[id] = n; store.set(S.ratingKey, saved);
    DE.emit('rating', id);
  };

  /* ---------------- settings ---------------- */
  DE.applySettings = function (s) {
    const S = DE.state;
    const next = blankSettings();
    if (s && typeof s === 'object') {
      Object.assign(next.studyInfo, s.studyInfo || {});
      Object.assign(next.dimScales, s.dimScales || {});
      Object.assign(next.dimTicks, s.dimTicks || {});
      Object.assign(next.dimMark, s.dimMark || {});
      if (Array.isArray(s.hidden)) next.hidden = s.hidden;
      if (Array.isArray(s.order)) next.order = s.order;
      if (s.objectives) next.objectives = s.objectives;
    }
    S.settings = next;
    if (next.hidden) S.hidden = new Set(next.hidden.filter((k) => DE.dim(k)));
    if (next.order) {
      const valid = next.order.filter((k) => DE.dim(k));
      S.order = valid.concat(S.order.filter((k) => !valid.includes(k)));
    }
    if (next.objectives) Object.assign(S.objectives, next.objectives);
    DE.emit('settings');
  };

  DE.exportSettings = function () {
    const S = DE.state;
    return { ...S.settings, hidden: [...S.hidden], order: S.order, objectives: S.objectives };
  };

  DE.scaleDomain = function (d) {
    const o = DE.state.settings.dimScales[d.key];
    if (d.numeric && Array.isArray(o) && o.length === 2 && o.every((x) => x !== '' && isFinite(+x))) return [+o[0], +o[1]];
    return d.domain;
  };

  /* ---------------- CSV export ---------------- */
  DE.toCSV = function (rows) {
    const S = DE.state;
    const cols = S.dataset.columns.slice();
    const hasRating = cols.some((c) => c.trim().toUpperCase() === 'RATING');
    if (!hasRating) cols.push('Rating');
    const hasAI = Object.keys(S.ai.scores).length > 0;
    if (hasAI) cols.push('AI Score');
    const out = rows.map((r) => {
      const o = { ...r.raw };
      if (hasRating) { const k = cols.find((c) => c.trim().toUpperCase() === 'RATING'); o[k] = r.values.Rating; }
      else o.Rating = r.values.Rating;
      if (hasAI) o['AI Score'] = S.ai.scores[r.id] ?? '';
      return o;
    });
    return d3.csvFormat(out, cols);
  };

  DE.download = function (name, content, type = 'text/plain') {
    const blob = content instanceof Blob ? content : new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  /* ---------------- color ---------------- */
  DE.colorScale = function () {
    const S = DE.state, d = DE.dim(S.colorBy);
    const fallback = () => getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#111';
    if (!d) return () => fallback();
    if (d.numeric) {
      const dom = DE.scaleDomain(d);
      const dark = DE.isDark();
      // ink → signal orange
      const lo = dark ? '#d6d6d1' : '#1a1a18', hi = dark ? '#ff6a26' : '#ff4f00';
      const s = d3.scaleLinear().domain(dom).range([lo, hi]).interpolate(d3.interpolateLab).clamp(true);
      const f = (r) => { const v = r.values[d.key]; return isNaN(v) ? fallback() : s(v); };
      f.scale = s; f.dim = d; return f;
    }
    const pal = [DE.isDark() ? '#ededea' : '#111111', '#ff4f00', '#8d8d89', '#2f5bea', '#1f8a4c', '#b04ad1', '#c49a12', '#6b4f3a', '#00a0a8', '#d92c20'];
    const s = d3.scaleOrdinal().domain(d.uniques).range(pal);
    const f = (r) => s(r.values[d.key]); f.scale = s; f.dim = d; return f;
  };

  DE.isDark = function () {
    const t = document.documentElement.getAttribute('data-theme');
    if (t) return t === 'dark';
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  };
})(window);
