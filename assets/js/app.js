/* ==========================================================================
   Paramorph — application UI
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const { $, $$, esc, store, fmt, debounce, designLabel } = DE.util;
  const S = DE.state;

  const SAMPLES = [
    { title: 'Wave Canopy', sub: '72 canopies · span, rise, waves → steel, deflection, shade', img: 'assets/img/samples/wave-canopy.png', csv: 'samples/wave-canopy/data.csv' },
    { title: 'Twisting Tower', sub: '96 towers · floors, twist, taper → GFA, wind, carbon', img: 'assets/img/samples/twisting-tower.png', csv: 'samples/twisting-tower/data.csv' },
    { title: 'Louvred Facade', sub: '108 facades · fin depth, spacing, angle → cooling, daylight, glare', img: 'assets/img/samples/louvred-facade.png', csv: 'samples/louvred-facade/data.csv' }
  ];

  /* ======================================================================
     Helpers
     ====================================================================== */
  let toastT;
  function toast(msg, ms = 2600) {
    const el = $('#toast'); el.textContent = msg; el.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, ms);
  }
  DE.toast = toast;
  /** Copies text; falls back to a hidden field where the clipboard API is blocked. */
  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); return toast(msg); } catch (e) { /* blocked or not a secure page */ }
    const host = $('dialog[open]') || document.body, t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; host.appendChild(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} t.remove(); toast(ok ? msg : 'This browser blocked copying. Select the text and copy it by hand.');
  }
  const busy = (on) => { $('#loading').hidden = !on; };
  const isMobile = () => window.matchMedia('(max-width: 960px)').matches;

  async function guard(fn, errEl) {
    busy(true);
    try { await fn(); if (errEl) errEl.hidden = true; return true; }
    catch (e) {
      console.error(e);
      let msg = e.message || String(e);
      if (location.protocol === 'file:' && /reach|fetch/i.test(msg)) msg += ' Browsers block loading files from a file:// page — run a local server (see README) or choose “This computer”.';
      if (errEl) { errEl.textContent = msg; errEl.hidden = false; } else toast(msg, 6000);
      return false;
    } finally { busy(false); }
  }

  function setTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    store.set('de.theme', t);
    $$('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', t === 'dark' ? '#0e0e0d' : '#f5f5f3'));
    if (S.rows.length) renderAllCharts();
  }

  /* ======================================================================
     Home ↔ app
     ====================================================================== */
  function showHome() {
    DE.lab.hide();
    document.body.classList.add('is-home');
    $('#home').hidden = false; $('#app').hidden = true;
    closeAI(); closeDetail(); toggleFilters(false);
    setUrlParam();
    window.scrollTo({ top: 0 });
  }
  function showApp() {
    DE.lab.hide();
    setLabParam();
    document.body.classList.remove('is-home');
    $('#home').hidden = true; $('#app').hidden = false;
  }

  function setLabParam() { try { const u = new URL(location.href); u.searchParams.delete('lab'); history.replaceState(null, '', u); } catch (e) {} }

  // Scroll to a section (keyboard 1 / 2)
  function setView(v) {
    const el = $(v === 'designs' ? '#sec-gallery' : '#sec-chart');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function toggleFilters(open) {
    const f = $('#sidebar');
    const on = open ?? !f.classList.contains('is-open');
    f.classList.toggle('is-open', on);
    $('#scrim').hidden = !on;
    $('#btn-sidebar').setAttribute('aria-expanded', String(on));
  }

  /* ======================================================================
     Selection / hover API used by charts
     ====================================================================== */
  DE.setHover = function (id) {
    if (S.hover === id) return;
    S.hover = id;
    DE.charts.drawHighlight(); DE.charts.scatterHighlight();
    $$('.is-hover[data-id]').forEach((n) => n.classList.remove('is-hover'));
    if (id != null) $$(`[data-id="${id}"]`).forEach((n) => n.classList.add('is-hover'));
  };
  DE.select = function (id) {
    S.selected = id;
    DE.charts.drawHighlight(); DE.charts.scatterHighlight();
    $$('.is-selected[data-id]').forEach((n) => n.classList.remove('is-selected'));
    if (id != null) {
      $$(`[data-id="${id}"]`).forEach((n) => n.classList.add('is-selected'));
      openDetail();
    }
    DE.emit('select', id);
  };
  DE.setColorBy = function (key) {
    S.colorBy = key; $('#color-by').value = key;
    renderAllCharts(); updateSliderCounts(); renderGallery(true);
  };

  /* ======================================================================
     Home page
     ====================================================================== */
  function renderSamples() {
    const n = SAMPLES.length + 1, pad = (i) => String(i).padStart(2, '0');
    $('#samples').innerHTML = SAMPLES.map((s, i) => `
      <button class="reel__item" data-sample="${i}" aria-label="Open sample: ${esc(s.title)}">
        <span class="reel__frame"><img src="${esc(s.img)}" alt="" loading="lazy"></span>
        <span class="reel__cap"><span><b>${esc(s.title)}</b><br>${esc(s.sub)}</span><span>${pad(i + 1)} / ${pad(n)}</span></span>
      </button>`).join('') + `
      <button class="reel__item reel__drop" id="dropzone" aria-label="Open your own CSV">
        <span class="reel__frame"><span><b>Your study</b>Drop a CSV or a folder<br>or click to choose</span></span>
        <span class="reel__cap"><span><b>Open data</b><br>in: · out: · img · threeD</span><span>${pad(n)} / ${pad(n)}</span></span>
      </button>`;
  }

  // Live readouts on the home screen: local time and cursor position
  function startReadouts() {
    const clock = $('#clock'), xy = $('#xy');
    const tick = () => { if (!$('#home').hidden) clock.textContent = new Date().toLocaleTimeString('en-GB', { hour12: false }); };
    tick(); setInterval(tick, 1000);
    const p4 = (v) => String(Math.max(0, Math.round(v))).padStart(4, '0');
    window.addEventListener('pointermove', (e) => { if (!$('#home').hidden) xy.textContent = `X ${p4(e.clientX)} Y ${p4(e.clientY)}`; }, { passive: true });
  }

  function loadSample(i) {
    const s = SAMPLES[i];
    const abs = (p) => new URL(p, location.href).href;
    return guard(() => DE.loadFromUrl(abs(s.csv), { name: s.title, settingsUrl: s.settings ? abs(s.settings) : undefined })
      .then(() => setUrlParam('sample', String(i + 1))));
  }

  function setUrlParam(k, v) {
    try {
      const u = new URL(location.href);
      ['sample', 'data', 'ID', 'lab'].forEach((x) => u.searchParams.delete(x));
      if (k && v != null) u.searchParams.set(k, v);
      history.replaceState(null, '', u);
    } catch (e) {}
  }

  /* ======================================================================
     Dataset → UI
     ====================================================================== */
  DE.on('dataset', () => {
    showApp();
    closeDetail();
    galleryLimit = PAGE;
    renderStudyName();
    fillSelects();
    buildSliders();
    renderObjectives();
    renderDatasetInfo();
    renderAxisToggles();
    resetThread();
    if (S.dataset.missingAssets) toast('Loaded the numbers only. To see images and 3D models, open the whole folder instead of just the CSV.', 7000);
    requestAnimationFrame(() => { renderAllCharts(); updateCounts(); updateSliderCounts(); renderGallery(true); });
    window.scrollTo({ top: 0 });
    $('#main').focus({ preventScroll: true });
  });

  DE.on('filter', () => {
    updateCounts(); syncSlidersFromBrushes(); updateSliderCounts();
    DE.charts.drawLines(); DE.charts.renderScatter();
    renderGalleryDebounced();
  });
  DE.on('base', () => { updateCounts(); buildSliders(); renderAllCharts(); renderGallery(true); });
  DE.on('order', () => { DE.charts.renderPC(); renderAxisToggles(); });
  DE.on('settings', () => { renderStudyName(); renderDatasetInfo(); renderAxisToggles(); buildSliders(); renderObjectives(); renderAllCharts(); renderGallery(true); });
  DE.on('rating', (id) => {
    if (S.brushes.Rating) DE.refilter();
    renderGallery(false);
    DE.charts.renderPC(); updateSliderCounts();
  });

  function renderDatasetInfo() {
    const ds = S.dataset;
    $('#dataset-name').textContent = S.settings.studyInfo.name || ds.name || 'Untitled study';
    const ins = S.dims.filter((d) => d.kind === 'in').length, outs = S.dims.filter((d) => d.kind === 'out').length;
    $('#dataset-kv').innerHTML = [
      ['Designs', S.rows.length.toLocaleString()], ['Inputs', ins], ['Results', outs],
      ['Images', ds.hasImages ? 'Yes' : 'No'], ['3D models', ds.hasModels ? 'Yes' : 'No']
    ].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  }

  function renderAxisToggles() {
    $('#axis-toggles').innerHTML = S.order.map((k) => {
      const d = DE.dim(k);
      return `<label class="axis-toggle"><input type="checkbox" data-axis="${esc(k)}" ${S.hidden.has(k) ? '' : 'checked'}>
        <span>${esc(d.label)}</span><span class="tag ${d.kind === 'out' ? 'tag--out' : ''}">${d.kind === 'out' ? 'result' : d.kind === 'in' ? 'input' : d.kind === 'rating' ? 'rating' : 'other'}</span></label>`;
    }).join('');
  }

  function renderStudyName() {
    const name = S.settings.studyInfo.name || S.dataset.name || 'Untitled study';
    $('#study-name').textContent = name + (S.settings.studyInfo.date ? ' · ' + S.settings.studyInfo.date : '');
    document.title = name + ' — Paramorph';
  }

  function updateCounts() {
    const n = S.filtered.length, total = S.base.size;
    $('#count-n').textContent = n.toLocaleString();
    $('#count-total').textContent = total.toLocaleString();
    $('#count-meter').style.width = (total ? (n / total) * 100 : 0) + '%';
    $('#gallery-count').textContent = n.toLocaleString();
    $('#ai-n-filtered').textContent = n; $('#ai-n-all').textContent = total;
    $('#btn-undo').disabled = !S.history.length;
    $('#btn-keep').disabled = n === total || n === 0; $('#btn-exclude').disabled = n === total || n === 0;
    const filtered = Object.keys(S.brushes).length || S.idFilter || S.history.length || total !== S.rows.length;
    $('#btn-reset').disabled = !filtered;

    const pills = [];
    if (S.idFilter) pills.push(`<span class="pill"><span>✦ ${esc(S.idFilter.label)}</span><button data-unid aria-label="Clear AI picks">×</button></span>`);
    if (total !== S.rows.length) pills.push(`<span class="pill"><span>${total} kept of ${S.rows.length}</span><button data-unbase aria-label="Restore all designs">×</button></span>`);
    $('#active-filters').innerHTML = pills.join('');
  }

  function fillSelects() {
    const num = S.dims.filter((d) => d.numeric);
    const opt = (d, sel) => `<option value="${esc(d.key)}"${d.key === sel ? ' selected' : ''}>${esc(d.label)}</option>`;
    $('#color-by').innerHTML = S.dims.map((d) => opt(d, S.colorBy)).join('');
    $('#sort-by').innerHTML = '<option value="__id">Design number</option>' + num.map((d) => opt(d, S.sort.key)).join('') + '<option value="__ai">AI score</option>';
    const outs = num.filter((d) => d.kind === 'out');
    const pool = outs.length >= 2 ? outs : num.filter((d) => d.kind !== 'rating');
    const x = pool[0], y = pool[1] || pool[0];
    $('#sc-x').innerHTML = num.map((d) => opt(d, x && x.key)).join('');
    $('#sc-y').innerHTML = num.map((d) => opt(d, y && y.key)).join('');
    $('#sort-dir').classList.toggle('is-flipped', S.sort.dir === 'asc');
  }

  function renderLegend() {
    const d = DE.dim(S.colorBy), el = $('#legend');
    if (!d) { el.innerHTML = ''; return; }
    const c = DE.colorScale();
    if (d.numeric) {
      const dom = DE.scaleDomain(d);
      const stops = d3.range(0, 1.01, 0.1).map((t) => `${c.scale(dom[0] + t * (dom[1] - dom[0]))} ${t * 100}%`).join(',');
      el.innerHTML = `<span>${esc(d.label)}</span><span>${fmt(dom[0])}</span><span class="legend__bar" style="background:linear-gradient(90deg,${stops})"></span><span>${fmt(dom[1])}</span>`;
    } else {
      el.innerHTML = `<span>${esc(d.label)}</span><span class="legend__cats">` + d.uniques.slice(0, 12).map((u) => `<span><i style="background:${c.scale(u)}"></i>${esc(u)}</span>`).join('') + '</span>';
    }
  }

  function renderAllCharts() {
    if (!S.rows.length || $('#app').hidden) return;
    DE.charts.renderPC(); DE.charts.renderScatter();
    renderLegend();
  }

  /* ======================================================================
     Sliders
     ====================================================================== */
  let sliders = {};
  function buildSliders() {
    sliders = {};
    const groups = { in: $('#sliders-in'), out: $('#sliders-out'), other: $('#sliders-other') };
    Object.values(groups).forEach((g) => { g.innerHTML = ''; });
    S.dims.forEach((d) => {
      if (S.hidden.has(d.key)) return;
      const g = d.kind === 'in' ? groups.in : d.kind === 'out' ? groups.out : groups.other;
      const host = document.createElement('div');
      g.appendChild(host);
      if (d.numeric) {
        sliders[d.key] = new DE.RangeSlider(host, d, { onChange: onSlider, onName: DE.setColorBy });
        const b = S.brushes[d.key];
        sliders[d.key].set(b ? b.slice() : null, false);
      } else {
        host.className = 'rs';
        host.innerHTML = `<div class="rs__head"><span class="rs__name">${esc(d.label)}</span><span class="rs__val">Any</span></div>
          <div class="rs__cats">${d.uniques.map((u) => `<button class="chip" data-cat="${esc(d.key)}" data-val="${esc(u)}">${esc(u)}</button>`).join('')}</div>`;
        host.querySelector('.rs__name').addEventListener('click', () => DE.setColorBy(d.key));
      }
    });
    $('#fg-in').hidden = !groups.in.children.length;
    $('#fg-out').hidden = !groups.out.children.length;
    $('#fg-other').hidden = !groups.other.children.length;
    syncSlidersFromBrushes();
    updateSliderCounts();
  }

  function onSlider(key, value) {
    if (value) S.brushes[key] = value.slice(); else delete S.brushes[key];
    DE.refilter();
    DE.charts.renderPC(); // move the chart brush to match
  }

  function syncSlidersFromBrushes() {
    Object.entries(sliders).forEach(([k, s]) => {
      const b = S.brushes[k];
      const cur = s.value;
      if (!b && cur) s.set(null, false);
      else if (b && (!cur || Math.abs(cur[0] - b[0]) > 1e-12 || Math.abs(cur[1] - b[1]) > 1e-12)) s.set(b.slice(), false);
    });
    $$('#sidebar .chip[data-cat]').forEach((c) => {
      const b = S.brushes[c.dataset.cat];
      c.classList.toggle('is-on', !!(b && b.includes(c.dataset.val)));
      c.closest('.rs').querySelector('.rs__val').textContent = b ? b.join(', ') : 'Any';
    });
  }

  // cross-filter: for each dimension, how many designs survive all *other* filters
  function updateSliderCounts() {
    const base = DE.baseRows();
    const keys = Object.keys(sliders);
    if (!keys.length) return;
    const saved = S.brushes;
    keys.forEach((k) => {
      const others = { ...saved }; delete others[k];
      S.brushes = others;
      const cross = base.filter(DE.passes);
      S.brushes = saved;
      sliders[k].setCounts(base.map((r) => r.values[k]), cross.map((r) => r.values[k]));
    });
  }

  /* ======================================================================
     Top matches + gallery + table
     ====================================================================== */
  const PAGE = 48;
  let galleryLimit = PAGE, layout = store.get('de.view', 'grid');
  const starsHTML = (n) => n ? `<span class="stars" aria-label="${n} stars">${'★'.repeat(n)}</span>` : '';

  function sortedRows() {
    const rows = S.filtered.slice();
    const k = S.sort.key, dir = S.sort.dir === 'asc' ? 1 : -1;
    const get = k === '__id' || !k ? (r) => r.id : k === '__ai' ? (r) => S.ai.scores[r.id] ?? -Infinity : (r) => r.values[k];
    rows.sort((a, b) => {
      const va = get(a), vb = get(b);
      if (typeof va === 'number' && typeof vb === 'number') {
        if (isNaN(va)) return 1; if (isNaN(vb)) return -1;
        return (va - vb) * dir || a.id - b.id;
      }
      return String(va).localeCompare(String(vb)) * dir;
    });
    return rows;
  }

  function keyFields() {
    return [S.sort.key, S.colorBy, ...S.dims.filter((d) => d.kind === 'out').map((d) => d.key)]
      .filter((k, i, a) => k && k[0] !== '_' && DE.dim(k) && a.indexOf(k) === i).slice(0, 3);
  }

  function imgFor(r) { return r.imgs[0] ? DE.resolve(r.imgs[0].src) : ''; }

  function renderGallery(resetLimit) {
    if (!S.rows.length) return;
    if (resetLimit) galleryLimit = PAGE;
    const rows = sortedRows();
    const color = DE.colorScale();
    $('#gallery').hidden = layout !== 'grid';
    $('#table-wrap').hidden = layout !== 'table';
    $$('[data-view]').forEach((b) => { const on = b.dataset.view === layout; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });

    if (layout === 'grid') {
      const fields = keyFields();
      $('#gallery').innerHTML = rows.slice(0, galleryLimit).map((r) => {
        const img = imgFor(r), ai = S.ai.scores[r.id];
        return `<button class="dcard glass${r.id === S.selected ? ' is-selected' : ''}" data-id="${r.id}" aria-label="${designLabel(r.id)}">
          <span class="dcard__media">
            <span class="ph" aria-hidden="true">${r.id}</span>
            ${img ? `<img src="${esc(img)}" alt="" loading="lazy" decoding="async" onload="this.previousElementSibling.hidden=true" onerror="this.remove()">` : ''}
            <span class="dcard__dot" style="background:${color(r)}"></span>
            ${ai != null ? `<span class="ai-badge">✦ ${ai}</span>` : ''}
          </span>
          <span class="dcard__body">
            <span class="dcard__top"><span class="dcard__id">${designLabel(r.id)}</span>${starsHTML(r.values.Rating)}</span>
            ${r.title ? `<span class="dcard__title">${esc(r.title)}</span>` : ''}
            <dl class="dcard__vals">${fields.map((k) => `<div><dt>${esc(k)}</dt><dd>${esc(fmt(r.values[k]))}</dd></div>`).join('')}</dl>
          </span>
        </button>`;
      }).join('') || '<p class="empty" style="grid-column:1/-1">No designs match the current filters.</p>';
    } else {
      const dims = DE.visibleDims();
      const hasAI = Object.keys(S.ai.scores).length;
      $('#table-wrap').innerHTML = `<table class="table"><thead><tr>
        <th data-sort="__id" class="${S.sort.key === '__id' ? 'is-sorted' : ''}">Design</th>
        ${hasAI ? `<th data-sort="__ai" class="${S.sort.key === '__ai' ? 'is-sorted' : ''}">AI</th>` : ''}
        ${dims.map((d) => `<th data-sort="${esc(d.key)}" class="${S.sort.key === d.key ? 'is-sorted' : ''}">${esc(d.label)}</th>`).join('')}
        </tr></thead><tbody>
        ${rows.slice(0, galleryLimit).map((r) => `<tr data-id="${r.id}" class="${r.id === S.selected ? 'is-selected' : ''}">
          <td><b>${designLabel(r.id)}</b></td>
          ${hasAI ? `<td>${S.ai.scores[r.id] ?? ''}</td>` : ''}
          ${dims.map((d) => `<td>${esc(d.kind === 'rating' ? (r.values.Rating ? '★'.repeat(r.values.Rating) : '') : fmt(r.values[d.key]))}</td>`).join('')}
        </tr>`).join('')}
        </tbody></table>`;
    }
    $('#btn-more').hidden = rows.length <= galleryLimit;
    $('#btn-more').textContent = `Show more (${(rows.length - galleryLimit).toLocaleString()})`;
  }
  const renderGalleryDebounced = debounce(() => renderGallery(true), 90);

  /* ======================================================================
     Detail sheet
     ====================================================================== */
  let mediaMode = '2d';
  function openDetail() { renderDetail(); closeAI(); $('#detail').hidden = false; }
  function closeDetail() { $('#detail').hidden = true; DE.viewer3d.dispose(); }

  function renderDetail() {
    const r = S.byId.get(S.selected); if (!r) return;
    $('#detail-title').textContent = designLabel(r.id);
    $('#detail-eyebrow').textContent = r.title || (S.settings.studyInfo.name || S.dataset.name || 'Design');
    const ai = S.ai.scores[r.id];
    $('#detail-ai').hidden = ai == null; $('#detail-ai').textContent = '✦ AI score ' + ai;

    const has3d = !!r.model;
    $('#detail-sim').hidden = !has3d;
    $('.media__tabs').hidden = !has3d;
    if (!has3d) mediaMode = '2d';
    $('#detail-imgsel-wrap').hidden = r.imgs.length < 2 || mediaMode === '3d';
    $('#detail-imgsel').innerHTML = r.imgs.map((im, i) => `<option value="${i}">${esc(im.name)}</option>`).join('');
    showMedia(r);

    const rating = r.values.Rating || 0;
    $('#detail-rating').innerHTML = [5, 4, 3, 2, 1].map((n) => `<button role="radio" aria-checked="${rating === n}" aria-label="${n} star${n > 1 ? 's' : ''}" data-rate="${n}" class="${n <= rating ? 'is-on' : ''}"><svg viewBox="0 0 24 24"><path d="M12 2.5l2.9 6.4 7 .7-5.3 4.7 1.6 6.9L12 17.6l-6.2 3.6 1.6-6.9L2.1 9.6l7-.7z"/></svg></button>`).join('');

    const block = (title, kind) => {
      const dims = S.dims.filter((d) => d.kind === kind && !S.hidden.has(d.key));
      if (!dims.length) return '';
      return `<div class="params"><p class="params__head">${title}</p><div class="params__list">
        ${dims.map((d) => {
          const v = r.values[d.key];
          let bar = '';
          if (d.numeric && isFinite(v)) {
            const [lo, hi] = DE.scaleDomain(d);
            const p = hi === lo ? 50 : Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));
            const mark = S.settings.dimMark[d.key];
            const mp = mark && mark.value !== '' && hi !== lo ? Math.max(0, Math.min(100, ((+mark.value - lo) / (hi - lo)) * 100)) : null;
            bar = `<div class="param__bar" title="Range ${fmt(lo)} – ${fmt(hi)}"><i style="left:${p}%"></i>${mp != null ? `<b style="left:${mp}%" title="Target ${esc(mark.value)}"></b>` : ''}</div>`;
          }
          return `<div class="param"><span class="param__k" title="${esc(d.label)}">${esc(d.label)}</span><span class="param__v">${esc(fmt(v))}</span>${bar}</div>`;
        }).join('')}</div></div>`;
    };
    $('#detail-params').innerHTML = block('Inputs', 'in') + block('Results', 'out') + block('Other', 'other');
  }

  function showMedia(r) {
    $$('[data-media]').forEach((b) => { const on = b.dataset.media === mediaMode; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
    const stage = $('#detail-stage'), v3 = $('#detail-3d');
    if (mediaMode === '3d' && r.model) {
      stage.hidden = true; v3.hidden = false;
      if (S.dataset.missingAssets && !/^(https?:|data:|blob:)/i.test(r.model)) { DE.viewer3d.dispose(); v3.innerHTML = missingMsg(); return; }
      DE.viewer3d.show(v3, DE.resolve(r.model));
    } else {
      v3.hidden = true; stage.hidden = false; DE.viewer3d.dispose();
      const i = +$('#detail-imgsel').value || 0;
      const src = r.imgs[i] ? DE.resolve(r.imgs[i].src) : '';
      if (S.dataset.missingAssets && src && !/^(https?:|data:|blob:)/i.test(src)) { stage.innerHTML = missingMsg(); return; }
      stage.innerHTML = src ? `<img src="${esc(src)}" alt="Image of ${designLabel(r.id)}">` : `<span class="ph">${r.id}</span>`;
      const img = stage.querySelector('img');
      if (img) img.onerror = () => { stage.innerHTML = `<p class="media__msg">Image not found<br><code>${esc(r.imgs[i].src)}</code></p>`; };
    }
  }

  function missingMsg() {
    return `<div class="media__msg">Images and 3D models in this CSV use relative paths, and a browser can't read files next to a CSV you picked on its own.<br><br><button type="button" class="btn btn--primary btn--sm" data-open-folder>Open the whole folder</button></div>`;
  }

  function stepDetail(dir) {
    const rows = sortedRows();
    if (!rows.length) return;
    const i = rows.findIndex((r) => r.id === S.selected);
    const next = rows[(i + dir + rows.length) % rows.length];
    if (next) DE.select(next.id);
  }

  /* ======================================================================
     AI panel
     ====================================================================== */
  let thread = [], session = {}, scope = 'filtered', running = null;
  const QUICK = [
    ['Which design is best?', 'Evaluate these designs against my goals. Rank the best options, explain the trade-offs between them and recommend one.'],
    ['What drives the results?', 'Explain which input parameters drive each result, with the direction and rough size of their effect. Point out any interactions or non-linear behaviour you can see in the data.'],
    ['Critique the open design', '__design'],
    ['What should I test next?', 'Based on this design space, which regions look promising but under-sampled? Suggest new parameter combinations to test next and why.'],
    ['Check targets', 'Check which designs meet the targets/thresholds. Flag outliers, suspicious values or data quality issues.']
  ];

  function openAI() {
    if (isMobile()) toggleFilters(false);
    closeDetail();
    $('#ai-panel').hidden = false; $('#btn-ai').setAttribute('aria-expanded', 'true');
    renderAgentSelect(); 
    if (!isMobile()) setTimeout(() => $('#ai-input').focus({ preventScroll: true }), 50);
  }
  function closeAI() { $('#ai-panel').hidden = true; $('#btn-ai').setAttribute('aria-expanded', 'false');  }

  function renderAgentSelect() {
    const list = DE.agents.list(), active = DE.agents.activeId();
    $('#ai-agent').innerHTML = list.map((a) => `<option value="${esc(a.id)}"${a.id === active ? ' selected' : ''}>${esc(a.name)}</option>`).join('');
  }
  DE.on('agents', renderAgentSelect);

  function renderObjectives() {
    const outs = S.dims.filter((d) => d.kind === 'out' && d.numeric);
    $('#ai-objectives').innerHTML = outs.length ? outs.map((d) => {
      const o = S.objectives[d.key] || { dir: null, w: 1 };
      return `<div class="objective" data-obj="${esc(d.key)}">
        <span class="objective__name" title="${esc(d.label)}">${esc(d.label)}</span>
        <span class="seg" role="radiogroup" aria-label="Goal for ${esc(d.label)}">
          ${[['', 'Any'], ['min', 'Lower'], ['max', 'Higher']].map(([v, l]) => `<button type="button" class="seg__btn${(o.dir || '') === v ? ' is-on' : ''}" data-dir="${v}" role="radio" aria-checked="${(o.dir || '') === v}">${l}</button>`).join('')}
        </span>
        <input class="input" type="number" min="0" step="0.5" value="${o.w ?? 1}" aria-label="Weight for ${esc(d.label)}" title="Importance" ${o.dir ? '' : 'disabled'}>
      </div>`;
    }).join('') : '<p class="hint">No numeric results (out: columns) in this dataset.</p>';
    const set = DE.analysis.objectivesList();
    $('#ai-goals-sum').textContent = set.length ? set.map((o) => `${o.dir === 'min' ? '↓' : '↑'} ${o.key}`).join(', ') : 'Tell the AI what “better” means';
  }

  function resetThread() {
    thread = []; session = {};
    $('#ai-thread').innerHTML = `<div class="ai-empty"><b>What would you like to know?</b>Pick a suggestion above or type a question. The AI sees the designs in scope, summary statistics and your goals. Design numbers in answers are tappable.</div>`;
  }

  function scopeRows() {
    if (scope === 'all') return { rows: DE.baseRows(), label: 'all designs' };
    if (scope === 'design') {
      const r = S.byId.get(S.selected);
      if (r) return { rows: DE.baseRows(), label: 'all designs, focusing on ' + designLabel(r.id), focus: r };
      return { rows: S.filtered, label: 'filtered designs' };
    }
    return { rows: S.filtered, label: 'current filtered selection' };
  }
  function syncScope() { $$('#ai-scope .seg__btn').forEach((b) => { const on = b.dataset.scope === scope; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', String(on)); }); }

  function addMsg(role, html, meta = '') {
    const el = document.createElement('div');
    el.className = 'msg msg--' + role;
    el.innerHTML = `<div class="msg__who"><span>${esc(meta)}</span></div><div class="msg__body">${html}</div>`;
    $('#ai-thread .ai-empty')?.remove();
    $('#ai-thread').appendChild(el);
    el.scrollIntoView({ block: 'end', behavior: 'smooth' });
    return el;
  }

  async function runAI(prompt) {
    if (running) return;
    let text = (prompt ?? $('#ai-input').value).trim();
    const custom = prompt == null;
    const sc = scopeRows();
    if (text === '__design') {
      if (S.selected == null) { toast('Open a design first — tap a card, a line or a dot.'); return; }
      text = `Critique ${designLabel(S.selected)} against the rest of the design space and my goals. What are its strengths and weaknesses, which designs beat it, and how could it be improved?`;
    }
    if (!text) text = 'Evaluate these designs against my goals and recommend the best options.';
    if (!sc.rows.length) { toast('No designs in scope.'); return; }

    const agent = DE.agents.get($('#ai-agent').value) || DE.agents.get('builtin');
    $('#ai-goals').open = false;
    $('#ai-input').value = ''; autosize();
    addMsg('user', esc(text));
    const pending = addMsg('agent', '<span class="thinking" aria-label="Thinking"><i></i><i></i><i></i></span>', agent.name);

    const brief = $('#ai-brief').value.trim();
    store.set('de.brief', brief);
    let focus = '';
    if (sc.focus) focus = designLabel(sc.focus.id) + ': ' + S.dims.map((d) => `${d.key}=${fmt(sc.focus.values[d.key])}`).join(', ');
    const ctxText = DE.analysis.buildContext({ rows: sc.rows, scopeLabel: sc.label, brief, maxRows: +agent.maxRows || 250, focus });
    const userContent = thread.length ? text : `${ctxText}\n\n# Request\n${text}`;
    const messages = thread.concat([{ role: 'user', content: userContent }]);

    const ctrl = new AbortController();
    running = ctrl;
    $('#ai-run').classList.add('is-stop'); $('#ai-run').setAttribute('aria-label', 'Stop');
    $('#ai-run').innerHTML = '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/></svg>';
    const t0 = performance.now();
    let phase = 'thinking…';
    const who = pending.querySelector('.msg__who');
    const tick = () => { who.innerHTML = `<span>${esc(agent.name)} · ${esc(phase)}</span><span>${Math.round((performance.now() - t0) / 1000)} s</span>`; };
    tick();
    const timer = setInterval(tick, 1000);
    const onProgress = (text, status) => {
      if (status) phase = status;
      if (text) pending.querySelector('.msg__body').innerHTML = `<div class="md">${DE.markdown(text)}</div><span class="thinking" aria-hidden="true"><i></i><i></i><i></i></span>`;
      tick();
    };
    try {
      const out = await DE.runAgent(agent, {
        system: DE.analysis.SYSTEM, messages, signal: ctrl.signal, session, onProgress,
        ctx: { summary: DE.analysis.summarize(sc.rows), scopeLabel: sc.label, custom }
      });
      clearInterval(timer);
      thread = messages.concat([{ role: 'assistant', content: out }]);
      const parsed = DE.analysis.parseResult(out);
      const shown = parsed ? out.replace(parsed.block, '') : out;
      pending.querySelector('.msg__who').innerHTML = `<span>${esc(agent.name)}</span><span>${((performance.now() - t0) / 1000).toFixed(1)} s</span>`;
      pending.querySelector('.msg__body').innerHTML = `<div class="md">${DE.markdown(shown || '(empty response)')}</div>`;
      const actions = document.createElement('div');
      actions.className = 'msg__actions';
      if (parsed) {
        if (parsed.top.length) actions.innerHTML += `<button class="btn btn--primary" data-act="picks">Show ${parsed.top.length} picks</button>`;
        if (Object.keys(parsed.scores).length) actions.innerHTML += `<button class="btn btn--tint" data-act="scores">Apply scores</button>`;
      }
      actions.innerHTML += '<button class="btn" data-act="copy">Copy</button><button class="btn" data-act="md">Save .md</button>';
      pending.querySelector('.msg__body').appendChild(actions);
      actions.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
        if (act === 'picks') {
          S.idFilter = { label: `${agent.name} picks (${parsed.top.length})`, ids: new Set(parsed.top) };
          if (parsed.scores && Object.keys(parsed.scores).length) S.ai = { scores: parsed.scores, top: parsed.top };
          DE.refilter(); toast('Showing the AI’s picks.');
          if (isMobile()) closeAI();
        }
        if (act === 'scores') {
          S.ai = { scores: parsed.scores, top: parsed.top };
          S.sort = { key: '__ai', dir: 'desc' }; $('#sort-by').value = '__ai'; $('#sort-dir').classList.remove('is-flipped');
          renderGallery(true);
          toast('AI scores applied.');
        }
        if (act === 'copy') copy(out, 'Copied.');
        if (act === 'md') DE.download('paramorph-evaluation.md', out, 'text/markdown');
      });
    } catch (e) {
      clearInterval(timer);
      pending.remove();
      if (e.name === 'AbortError') addMsg('error', 'Stopped.');
      else addMsg('error', esc(e.message || String(e)) + (agent.type !== 'builtin' ? '<br><br><button class="btn btn--sm" data-open-agents>Agent settings</button>' : ''));
    } finally {
      running = null;
      $('#ai-run').classList.remove('is-stop'); $('#ai-run').setAttribute('aria-label', 'Send');
      $('#ai-run').innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
    }
  }
  function autosize() { const t = $('#ai-input'); t.style.height = 'auto'; t.style.height = Math.min(160, t.scrollHeight) + 'px'; }

  /* ======================================================================
     Agents manager
     ====================================================================== */
  let editingId = null;
  function openAgents(id) {
    editingId = id || DE.agents.activeId();
    renderAgentsList(); renderAgentEdit();
    $('#dlg-agents').showModal();
  }
  function renderAgentsList() {
    $('#agents-list').innerHTML = DE.agents.list().map((a) => `
      <button type="button" class="agent-item${a.id === editingId ? ' is-on' : ''}" data-agent="${esc(a.id)}">
        <b>${esc(a.name)}</b><span class="hint">${a.id === DE.agents.activeId() ? '●' : ''}</span>
        <span class="hint" style="grid-column:1/-1">${esc(DE.agentTypes[a.type]?.label || a.type)}</span>
      </button>`).join('') + `<button type="button" class="btn btn--tint agent-add" id="agent-new">+ Add agent</button>`;
  }
  function renderAgentEdit(draft) {
    const a = draft || DE.agents.get(editingId);
    const el = $('#agent-edit');
    if (!a) { el.innerHTML = ''; return; }
    const T = DE.agentTypes[a.type];
    const field = (f) => {
      const v = a[f] ?? '';
      const type = f === 'apiKey' ? 'password' : f === 'maxTokens' ? 'number' : 'text';
      const ph = { baseUrl: (T.defaults && T.defaults.baseUrl) || 'https://…', model: a.type === 'openai' ? 'e.g. gpt-4.1, openai/gpt-4o, llama-3.3-70b…' : a.type === 'opencode' ? 'provider/model (optional)' : (T.defaults && T.defaults.model) || '', agentName: a.type === 'bridge' ? 'claude-code, opencode, codex, gemini-cli…' : 'build, plan… (optional)', headers: '{"X-Title": "Paramorph"}' }[f] || '';
      return `<div class="field"><label for="ag-${f}">${DE.agentFieldLabels[f]}</label><input class="input" id="ag-${f}" data-f="${f}" type="${type}" value="${esc(v)}" placeholder="${esc(ph)}" autocomplete="off"></div>`;
    };
    el.innerHTML = `
      ${a.builtin ? '' : `<p class="label" style="margin-bottom:8px">Quick setup</p><div class="preset-row">${DE.agents.presets.map((p, i) => `<button type="button" class="chip" data-preset="${i}">${esc(p.label)}</button>`).join('')}</div>`}
      <div class="grid2">
        <div class="field"><label for="ag-name">Name</label><input class="input" id="ag-name" data-f="name" value="${esc(a.name)}" ${a.builtin ? 'disabled' : ''}></div>
        <div class="field"><label for="ag-type">Type</label><select class="select" id="ag-type" ${a.builtin ? 'disabled' : ''}>${Object.entries(DE.agentTypes).filter(([k]) => k !== 'builtin' || a.builtin).map(([k, t]) => `<option value="${k}"${k === a.type ? ' selected' : ''}>${esc(t.label)}</option>`).join('')}</select></div>
      </div>
      <p class="notice">${esc(T.help)}${T.fields.includes('apiKey') ? ' Keys stay in this browser and are sent only to that provider.' : ''}</p>
      <div class="grid2">${T.fields.map(field).join('')}</div>
      ${a.type !== 'builtin' ? '<div class="field"><label for="ag-maxRows">Max designs sent</label><input class="input" id="ag-maxRows" data-f="maxRows" type="number" min="10" value="' + esc(a.maxRows ?? 250) + '"></div>' : ''}
      <div class="btn-row">
        <button type="button" class="btn btn--primary" id="agent-save">Save & use</button>
        <button type="button" class="btn" id="agent-test">Test</button>
        ${a.builtin ? '' : '<button type="button" class="btn btn--plain" id="agent-del" style="color:var(--danger)">Delete</button>'}
      </div>
      <p class="test-out" id="agent-test-out" aria-live="polite"></p>`;
    el.dataset.type = a.type;
    el.dataset.id = a.id;
  }
  function readAgentForm() {
    const el = $('#agent-edit');
    const base = DE.agents.get(el.dataset.id) || { id: el.dataset.id };
    const a = { ...base, type: $('#ag-type').value };
    $$('[data-f]', el).forEach((i) => { a[i.dataset.f] = i.type === 'number' ? (i.value === '' ? '' : +i.value) : i.value.trim(); });
    if (!a.name) a.name = DE.agentTypes[a.type].label;
    return a;
  }

  /* ======================================================================
     Settings + share + export
     ====================================================================== */
  function openSettings() {
    const st = S.settings;
    $('#set-name').value = st.studyInfo.name || ''; $('#set-date').value = st.studyInfo.date || '';
    $('#set-dims').innerHTML = `<thead><tr><th>Dimension</th><th>Show</th><th>Min</th><th>Max</th><th>Ticks</th><th>Target</th><th>Target label</th></tr></thead><tbody>` +
      S.dims.map((d) => {
        const sc = st.dimScales[d.key] || [], mk = st.dimMark[d.key] || {};
        const dis = d.numeric ? '' : 'disabled';
        return `<tr data-k="${esc(d.key)}"><td><span class="tag ${d.kind === 'out' ? 'tag--out' : ''}">${d.kind === 'out' ? 'result' : d.kind === 'in' ? 'input' : d.kind}</span> ${esc(d.label)}</td>
          <td><input type="checkbox" class="s-show" ${S.hidden.has(d.key) ? '' : 'checked'} aria-label="Show ${esc(d.label)}"></td>
          <td><input class="input s-min" type="number" step="any" placeholder="${d.numeric ? fmt(d.domain[0]) : ''}" value="${esc(sc[0] ?? '')}" ${dis}></td>
          <td><input class="input s-max" type="number" step="any" placeholder="${d.numeric ? fmt(d.domain[1]) : ''}" value="${esc(sc[1] ?? '')}" ${dis}></td>
          <td><input class="input s-ticks" type="number" min="2" max="20" value="${esc(st.dimTicks[d.key] ?? '')}" ${dis}></td>
          <td><input class="input s-mark" type="number" step="any" value="${esc(mk.value ?? '')}" ${dis}></td>
          <td><input class="input s-prefix" type="text" placeholder="e.g. LEED" value="${esc(mk.prefix ?? '')}" ${dis}></td></tr>`;
      }).join('') + '</tbody>';
    $('#dlg-settings').showModal();
  }
  function applySettingsForm() {
    const next = { studyInfo: { name: $('#set-name').value.trim(), date: $('#set-date').value.trim() }, dimScales: {}, dimTicks: {}, dimMark: {}, hidden: [], order: S.order, objectives: S.objectives };
    $$('#set-dims tbody tr').forEach((tr) => {
      const k = tr.dataset.k;
      const mn = $('.s-min', tr).value, mx = $('.s-max', tr).value, tk = $('.s-ticks', tr).value, mk = $('.s-mark', tr).value, pf = $('.s-prefix', tr).value.trim();
      if (!$('.s-show', tr).checked) { next.hidden.push(k); delete S.brushes[k]; }
      if (mn !== '' || mx !== '') { const d = DE.dim(k); next.dimScales[k] = [mn !== '' ? +mn : d.domain[0], mx !== '' ? +mx : d.domain[1]]; }
      if (tk !== '') next.dimTicks[k] = +tk;
      if (mk !== '') next.dimMark[k] = { value: mk, prefix: pf };
    });
    DE.applySettings(next);
    DE.refilter();
    $('#dlg-settings').close();
    toast('Settings applied.');
  }

  function openShare() {
    const src = S.dataset.source || {};
    const sampleParam = new URL(location.href).searchParams.get('sample');
    let url = null;
    const base = location.origin + location.pathname;
    if (src.type === 'url' && src.url) url = base + '?data=' + encodeURIComponent(src.url);
    if (sampleParam) url = base + '?sample=' + sampleParam;
    $('#share-body').innerHTML = url ? `
      <div class="field"><label class="label">Link</label><div class="share-row"><input class="input" readonly value="${esc(url)}" id="share-url"><button type="button" class="btn btn--primary" data-copy="#share-url">Copy</button></div></div>
      <div class="field"><label class="label">Embed</label><div class="share-row"><input class="input" readonly id="share-embed" value="${esc(`<iframe src="${url}&min=true" width="100%" height="720" style="border:0;border-radius:16px"></iframe>`)}"><button type="button" class="btn" data-copy="#share-embed">Copy</button></div></div>
      <p class="hint">Anyone with the link sees the same data. Ratings, filters and AI keys stay in each person’s own browser.</p>` : `
      <p class="notice">This study was opened from your computer, so it doesn’t have a public link yet.</p>
      <p class="hint">Put <code>data.csv</code> (plus images, models and <code>settings.json</code>) in a public folder — a GitHub repository with Pages turned on works well — then open it with <b>Open data → Web link</b>. Sharing will then work for everyone.</p>`;
    $('#dlg-share').showModal();
  }

  function exportAs(kind) {
    const name = (S.settings.studyInfo.name || S.dataset.name || 'paramorph').replace(/[^\w-]+/g, '_');
    if (kind === 'selection') DE.download(name + '_selection.csv', DE.toCSV(S.filtered), 'text/csv');
    if (kind === 'all') DE.download(name + '.csv', DE.toCSV(S.rows), 'text/csv');
    if (kind === 'settings') DE.download('settings.json', JSON.stringify(DE.exportSettings(), null, 2), 'application/json');
    if (kind === 'png') {
      setTimeout(async () => { const blob = await DE.charts.pcPNG(); if (blob) DE.download(name + '_chart.png', blob); }, 80);
    }
  }

  /* ======================================================================
     Wiring
     ====================================================================== */
  function wire() {
    $('#btn-theme').addEventListener('click', () => setTheme(DE.isDark() ? 'light' : 'dark'));
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (!store.get('de.theme')) { renderAllCharts(); } });
    $('#brand').addEventListener('click', (e) => { if ((S.rows.length || document.body.classList.contains('is-lab')) && !document.body.classList.contains('is-home')) { e.preventDefault(); showHome(); } });

    // home
    renderSamples(); startReadouts();
    $('#samples').addEventListener('click', (e) => { const b = e.target.closest('[data-sample]'); if (b) loadSample(+b.dataset.sample); });
    $('#btn-hero-sample').addEventListener('click', () => loadSample(0));
    $$('[data-lab]').forEach((b) => b.addEventListener('click', () => DE.lab.open(b.dataset.lab)));

    // load dialog
    const openLoad = () => { $('#load-error').hidden = true; $('#in-gkey').value = store.get('de.gkey', ''); $('#dlg-load').showModal(); };
    $('#btn-load').addEventListener('click', openLoad);
    $('#btn-hero-load').addEventListener('click', openLoad);
    $$('#dlg-load .tab').forEach((t) => t.addEventListener('click', () => {
      $$('#dlg-load .tab').forEach((x) => { const on = x === t; x.classList.toggle('is-on', on); x.setAttribute('aria-selected', String(on)); });
      $$('#dlg-load .tabpanel').forEach((p) => { p.hidden = p.dataset.panel !== t.dataset.tab; });
      $('#btn-load-go').hidden = t.dataset.tab === 'upload';
    }));
    $('#btn-load-go').hidden = true;
    $('#in-csv').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      if (await guard(() => DE.loadFromFile(f), $('#load-error'))) { $('#dlg-load').close(); setUrlParam(); }
      e.target.value = '';
    });
    $('#in-folder').addEventListener('change', async (e) => {
      if (!e.target.files.length) return;
      if (await guard(() => DE.loadFromFolder(e.target.files), $('#load-error'))) { $('#dlg-load').close(); setUrlParam(); }
      e.target.value = '';
    });
    $('#btn-load-go').addEventListener('click', async () => {
      const tab = $('#dlg-load .tab.is-on').dataset.tab;
      if (tab === 'url') {
        const v = $('#in-url').value;
        if (await guard(() => DE.loadFromUrl(v), $('#load-error'))) { $('#dlg-load').close(); setUrlParam('data', v.trim()); }
      } else if (tab === 'drive') {
        const key = $('#in-gkey').value.trim(); store.set('de.gkey', key);
        if (await guard(() => DE.loadFromDrive($('#in-gdrive').value.trim(), key), $('#load-error'))) { $('#dlg-load').close(); setUrlParam(); }
      }
    });
    $('#in-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#btn-load-go').click(); } });

    // drop anywhere
    const dz = $('#dropzone');
    $('#drop-input').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) guard(() => DE.loadFromFile(f)); e.target.value = ''; });
    dz.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openLoad(); });
    ['dragenter', 'dragover'].forEach((ev) => window.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach((ev) => window.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('is-over'); }));
    window.addEventListener('drop', async (e) => {
      const dt = e.dataTransfer; if (!dt) return;
      const hasDir = Array.from(dt.items || []).some((i) => i.webkitGetAsEntry && i.webkitGetAsEntry() && i.webkitGetAsEntry().isDirectory);
      if (hasDir) {
        const items = await DE.readDroppedItems(dt.items);
        guard(() => DE.loadFromFolder(items)); return;
      }
      const files = dt.files;
      if (!files || !files.length) return;
      const csv = Array.from(files).find((f) => /\.csv$/i.test(f.name));
      if (files.length > 1) guard(() => DE.loadFromFolder(files));
      else if (csv) guard(() => DE.loadFromFile(csv));
      else toast('Please drop a .csv file or a folder.');
    });

    // sidebar
    $('#btn-sidebar').addEventListener('click', () => toggleFilters());
    $('#scrim').addEventListener('click', () => toggleFilters(false));
    $('#axis-toggles').addEventListener('change', (e) => {
      const k = e.target.dataset.axis; if (!k) return;
      if (e.target.checked) S.hidden.delete(k); else { S.hidden.add(k); if (S.brushes[k]) { delete S.brushes[k]; DE.refilter(); } }
      buildSliders(); DE.charts.renderPC();
    });
    $('#btn-share').addEventListener('click', openShare);
    $('#btn-settings').addEventListener('click', openSettings);

    // more menu
    const menu = $('#menu-export .menu__list');
    const setMenu = (open) => { menu.hidden = !open; $('#btn-export').setAttribute('aria-expanded', String(open)); };
    $('#btn-export').addEventListener('click', (e) => { e.stopPropagation(); setMenu(menu.hidden); });
    document.addEventListener('click', () => setMenu(false));
    menu.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
      setMenu(false);
      if (act === 'load') openLoad();
      if (act === 'settings') openSettings();
      if (act === 'share') openShare();
      if (act === 'agents') openAgents();
      if (act === 'home') showHome();
      if (act.startsWith('export-')) exportAs(act.slice(7));
    });

    // filters
    $('#sidebar').addEventListener('click', (e) => {
      const c = e.target.closest('.chip[data-cat]');
      if (c) {
        const k = c.dataset.cat, v = c.dataset.val;
        const cur = new Set(S.brushes[k] || []);
        cur.has(v) ? cur.delete(v) : cur.add(v);
        if (cur.size) S.brushes[k] = [...cur]; else delete S.brushes[k];
        DE.refilter(); DE.charts.renderPC(); return;
      }
      const b = e.target.closest('.pill button');
      if (b) {
        if (b.hasAttribute('data-unid')) { S.idFilter = null; DE.refilter(); }
        if (b.hasAttribute('data-unbase')) DE.resetAll();
      }
    });
    $('[data-close="sidebar"]').addEventListener('click', () => toggleFilters(false));
    $('#btn-reset').addEventListener('click', () => { DE.resetAll(); toast('Showing all designs.'); });
    $('#color-by').addEventListener('change', (e) => DE.setColorBy(e.target.value));
    $('#btn-keep').addEventListener('click', () => { DE.keepFiltered(); toast(`Kept ${S.base.size} designs.`); });
    $('#btn-exclude').addEventListener('click', () => { DE.excludeFiltered(); toast(`${S.base.size} designs remain.`); });
    $('#btn-undo').addEventListener('click', () => DE.undo());
    ['#sc-x', '#sc-y', '#sc-pareto'].forEach((s) => $(s).addEventListener('change', () => DE.charts.renderScatter()));

    // designs
    $('#sort-by').addEventListener('change', (e) => { S.sort.key = e.target.value; renderGallery(true); });
    $('#sort-dir').addEventListener('click', () => { S.sort.dir = S.sort.dir === 'asc' ? 'desc' : 'asc'; $('#sort-dir').classList.toggle('is-flipped', S.sort.dir === 'asc'); renderGallery(true); });
    $$('[data-view]').forEach((b) => b.addEventListener('click', () => { layout = b.dataset.view; store.set('de.view', layout); renderGallery(true); }));
    $('#btn-more').addEventListener('click', () => { galleryLimit += PAGE * 2; renderGallery(false); });
    const itemId = (e) => { const n = e.target.closest('[data-id]'); return n && n.matches('.dcard, tr') ? +n.dataset.id : null; };
    ['#gallery', '#table-wrap'].forEach((s) => {
      $(s).addEventListener('click', (e) => {
        const th = e.target.closest('th[data-sort]');
        if (th) { const k = th.dataset.sort; if (S.sort.key === k) S.sort.dir = S.sort.dir === 'asc' ? 'desc' : 'asc'; else S.sort = { key: k, dir: 'desc' }; $('#sort-by').value = k; renderGallery(true); return; }
        const id = itemId(e); if (id != null) DE.select(id);
      });
      $(s).addEventListener('mouseover', (e) => { const id = itemId(e); if (id != null) DE.setHover(id); });
      $(s).addEventListener('mouseleave', () => DE.setHover(null));
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((ents) => { if (ents.some((x) => x.isIntersecting) && !$('#btn-more').hidden) $('#btn-more').click(); }, { rootMargin: '600px' }).observe($('#btn-more'));
    }

    // detail
    $('#detail-prev').addEventListener('click', () => stepDetail(-1));
    $('#detail-next').addEventListener('click', () => stepDetail(1));
    $$('[data-close="detail"]').forEach((b) => b.addEventListener('click', closeDetail));
    $$('[data-media]').forEach((b) => b.addEventListener('click', () => { mediaMode = b.dataset.media; $('#detail-imgsel-wrap').hidden = mediaMode === '3d' || S.byId.get(S.selected).imgs.length < 2; showMedia(S.byId.get(S.selected)); }));
    $('#detail-media').addEventListener('click', (e) => { if (e.target.closest('[data-open-folder]')) $('#in-folder').click(); });
    $('#detail-imgsel').addEventListener('change', () => showMedia(S.byId.get(S.selected)));
    $('#detail-rating').addEventListener('click', (e) => {
      const b = e.target.closest('[data-rate]'); if (!b) return;
      const r = S.byId.get(S.selected), n = +b.dataset.rate;
      DE.setRating(r.id, r.values.Rating === n ? 0 : n); renderDetail();
    });
    $('#detail-ask').addEventListener('click', () => { closeDetail(); scope = 'design'; syncScope(); openAI(); runAI('__design'); });
    $('#detail-sim').addEventListener('click', () => { const id = S.selected; closeDetail(); DE.lab.open('wind', S.rows.filter((r) => r.model).findIndex((r) => r.id === id) + 1); });
    $('#detail-copy').addEventListener('click', () => {
      const r = S.byId.get(S.selected);
      const txt = designLabel(r.id) + '\n' + S.dims.map((d) => `${d.key}\t${r.values[d.key]}`).join('\n');
      copy(txt, 'Values copied.');
    });

    // AI
    $('#btn-ai').addEventListener('click', () => { $('#ai-panel').hidden ? openAI() : closeAI(); });
    $('[data-close="ai-panel"]').addEventListener('click', closeAI);
    $('#ai-agent').addEventListener('change', (e) => { DE.agents.setActive(e.target.value); session = {}; });
    $('#ai-manage').addEventListener('click', () => openAgents());
    $('#ai-brief').value = store.get('de.brief', '');
    $('#ai-quick').innerHTML = QUICK.map(([l], i) => `<button type="button" data-q="${i}">${esc(l)}</button>`).join('');
    $('#ai-quick').addEventListener('click', (e) => { const b = e.target.closest('[data-q]'); if (b) runAI(QUICK[+b.dataset.q][1]); });
    $('#ai-form').addEventListener('submit', (e) => { e.preventDefault(); if (running) running.abort(); else runAI(); });
    $('#ai-input').addEventListener('input', autosize);
    $('#ai-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#ai-form').requestSubmit(); } });
    $('#ai-clear').addEventListener('click', resetThread);
    $('#ai-scope').addEventListener('click', (e) => { const b = e.target.closest('[data-scope]'); if (!b) return; scope = b.dataset.scope; syncScope(); });
    $('#ai-objectives').addEventListener('click', (e) => {
      const b = e.target.closest('[data-dir]'); if (!b) return;
      const k = b.closest('[data-obj]').dataset.obj;
      S.objectives[k] = { ...(S.objectives[k] || { w: 1 }), dir: b.dataset.dir || null };
      store.set(S.objKey, S.objectives); renderObjectives(); DE.emit('goals');
      if ($('#sc-pareto').checked) DE.charts.renderScatter();
    });
    $('#ai-objectives').addEventListener('change', (e) => {
      if (!e.target.matches('input')) return;
      const k = e.target.closest('[data-obj]').dataset.obj;
      S.objectives[k] = { ...(S.objectives[k] || {}), w: Math.max(0, +e.target.value || 0) };
      store.set(S.objKey, S.objectives);
    });
    $('#ai-thread').addEventListener('click', (e) => {
      const a = e.target.closest('.design-ref'); if (a) { e.preventDefault(); DE.select(+a.dataset.id); return; }
      if (e.target.closest('[data-open-agents]')) openAgents();
    });

    // agents dialog
    $('#agents-list').addEventListener('click', (e) => {
      if (e.target.closest('#agent-new')) {
        const a = { id: DE.agents.newId(), name: 'New agent', type: 'anthropic', ...DE.agentTypes.anthropic.defaults };
        editingId = a.id; DE.agents.upsert(a); renderAgentsList(); renderAgentEdit(); return;
      }
      const b = e.target.closest('[data-agent]'); if (!b) return;
      editingId = b.dataset.agent; renderAgentsList(); renderAgentEdit();
    });
    $('#agent-edit').addEventListener('change', (e) => {
      if (e.target.id === 'ag-type') { const a = readAgentForm(); Object.assign(a, DE.agentTypes[a.type].defaults || {}); renderAgentEdit(a); }
    });
    $('#agent-edit').addEventListener('click', async (e) => {
      const p = e.target.closest('[data-preset]');
      if (p) {
        const pr = DE.agents.presets[+p.dataset.preset];
        const cur = readAgentForm();
        const a = { id: cur.id, apiKey: cur.type === pr.type ? cur.apiKey : '', ...DE.agentTypes[pr.type].defaults, ...pr };
        delete a.label; renderAgentEdit(a); return;
      }
      if (e.target.id === 'agent-save') {
        const a = readAgentForm(); DE.agents.upsert(a); DE.agents.setActive(a.id); session = {};
        renderAgentsList(); renderAgentSelect(); toast(`“${a.name}” is ready.`);
      }
      if (e.target.id === 'agent-del') {
        DE.agents.remove(editingId); editingId = 'builtin';
        if (!DE.agents.get(DE.agents.activeId())) DE.agents.setActive('builtin');
        renderAgentsList(); renderAgentEdit(); renderAgentSelect();
      }
      if (e.target.id === 'agent-test') {
        const out = $('#agent-test-out'); out.className = 'test-out'; out.textContent = 'Testing…';
        try { out.textContent = '✓ ' + await DE.testAgent(readAgentForm()); out.classList.add('ok'); }
        catch (err) { out.textContent = err.message; out.classList.add('err'); }
      }
    });
    $('#agents-export').addEventListener('click', () => {
      const list = DE.agents.list().map((a) => ({ ...a, apiKey: a.apiKey ? '' : undefined }));
      DE.download('paramorph-agents.json', JSON.stringify({ agents: list }, null, 2), 'application/json');
      toast('Exported without API keys.');
    });
    $('#agents-import').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const j = JSON.parse(await f.text());
        const incoming = Array.isArray(j) ? j : j.agents;
        if (!Array.isArray(incoming)) throw new Error('Expected {"agents": [...]}');
        const list = DE.agents.list();
        incoming.forEach((a) => {
          if (!a || !DE.agentTypes[a.type] || a.type === 'builtin') return;
          const item = { ...a, id: a.id || DE.agents.newId(), name: a.name || DE.agentTypes[a.type].label };
          const i = list.findIndex((x) => x.id === item.id);
          if (i >= 0) list[i] = { ...list[i], ...item, apiKey: item.apiKey || list[i].apiKey }; else list.push(item);
        });
        DE.agents.save(list); renderAgentsList(); renderAgentEdit(); toast(`Imported ${incoming.length} agent(s).`);
      } catch (err) { toast('Import failed: ' + err.message, 5000); }
      e.target.value = '';
    });

    // settings + share
    $('#set-apply').addEventListener('click', applySettingsForm);
    $('#set-import').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { DE.applySettings(JSON.parse(await f.text())); $('#dlg-settings').close(); toast('Settings imported.'); }
      catch (err) { toast('That settings file could not be read.'); }
      e.target.value = '';
    });
    $('#share-body').addEventListener('click', (e) => {
      const b = e.target.closest('[data-copy]'); if (!b) return;
      const i = $(b.dataset.copy); i.select(); copy(i.value, 'Copied.');
    });

    // keyboard
    document.addEventListener('keydown', (e) => {
      if ($('dialog[open]')) return;
      if (e.key === 'Escape') {
        if (!$('#detail').hidden) closeDetail();
        else if (!$('#ai-panel').hidden) closeAI();
        else toggleFilters(false);
        return;
      }
      if (e.target.closest('input, textarea, select, [contenteditable], .rs__thumb')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 't') $('#btn-theme').click();
      if (k === 'o') openLoad();
      if (!S.rows.length || document.body.classList.contains('is-lab')) return;
      if (e.key === 'ArrowRight' && !$('#detail').hidden) stepDetail(1);
      if (e.key === 'ArrowLeft' && !$('#detail').hidden) stepDetail(-1);
      if (k === 'r') DE.resetAll();
      if (k === 'u') DE.undo();
      if (k === '1') setView('explore');
      if (k === '2') setView('designs');
    });

    const ro = new ResizeObserver(debounce(() => renderAllCharts(), 120));
    ro.observe($('#pc-scroll'));
  }

  /* ======================================================================
     Boot
     ====================================================================== */
  // Hooks used by the MCP live link (live.js)
  DE.ui = {
    showHome, showApp,
    refresh() {
      if (!S.rows.length) return;
      if (S.sort.key === '__ai') { $('#sort-by').value = '__ai'; $('#sort-dir').classList.remove('is-flipped'); }
      renderObjectives(); renderAllCharts(); renderGallery(true);
      if (S.selected != null && !$('#detail').hidden) renderDetail();
      DE.emit('scores');
    },
    async loadUrl(url, name) {
      busy(true);
      try { await DE.loadFromUrl(url, name ? { name } : {}); setUrlParam(); }
      finally { busy(false); }
    }
  };

  function boot() {
    wire();
    renderAgentSelect();
    resetThread();
    const q = new URLSearchParams(location.search);
    if (q.get('min') === 'true') document.body.classList.add('min-ui');
    if (q.get('theme') === 'dark' || q.get('theme') === 'light') setTheme(q.get('theme'));
    let data = q.get('data');
    if (!data && q.get('ID')) { try { data = atob(q.get('ID')); } catch (e) {} } // older base64 share links
    const lab = q.get('lab'), openLab = (ok) => { if (ok && lab) DE.lab.open(lab); };
    if (data) guard(() => DE.loadFromUrl(data)).then(openLab);
    else if (q.get('sample')) loadSample(Math.max(0, Math.min(SAMPLES.length - 1, (+q.get('sample') || 1) - 1))).then(openLab);
    else if (lab) DE.lab.open(lab);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})(window.DE);
