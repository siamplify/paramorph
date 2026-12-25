/* ==========================================================================
   Paramorph — simulation workspace (wind · solar · structure)
   Model picker, controls, 3D view, results. The physics lives in wind.js,
   solar.js and structure.js; everything runs in this browser.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const { $, $$, esc, fmt } = DE.util, G = DE.simGeometry, W = DE.wind, SOL = DE.solar, FE = DE.structure, L = DE.lab = {};
  const rad = Math.PI / 180, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), n1 = (v, d = 1) => (isFinite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 }) : '—');
  const CORES = clamp((navigator.hardwareConcurrency || 4) - 1, 1, 8);
  const TITLES = { wind: 'Wind simulation', solar: 'Solar radiation', structure: 'Structural simulation' };
  const SAMPLES = { canopy: ['Wave Canopy', 'samples/wave-canopy/data.csv', 50], tower: ['Twisting Tower', 'samples/twisting-tower/data.csv', 41], facade: ['Louvred Facade', 'samples/louvred-facade/data.csv', 62] };
  const CITIES = { dhaka: ['Dhaka', 23.81, 90.41, 6, 8], delhi: ['New Delhi', 28.61, 77.21, 5.5, 216], dubai: ['Dubai', 25.2, 55.27, 4, 5], singapore: ['Singapore', 1.35, 103.82, 8, 15], cairo: ['Cairo', 30.04, 31.24, 2, 23], london: ['London', 51.51, -0.13, 0, 11], stuttgart: ['Stuttgart', 48.78, 9.18, 1, 245], newyork: ['New York', 40.71, -74.01, -5, 10], miami: ['Miami', 25.76, -80.19, -5, 2], sydney: ['Sydney', -33.87, 151.21, 10, 39] };
  const PERIODS = { year: ['Whole year', 1, 1, 12, 31], jun: ['21 June', 6, 21, 6, 21], dec: ['21 December', 12, 21, 12, 21], equ: ['Equinox, 20 March', 3, 20, 3, 20], hot: ['Hot season, Mar–May', 3, 1, 5, 31], custom: ['Custom dates'] };
  const COMBOS = { sls: ['Service: 1.0 G + 1.0 Q + 1.0 W', 1, 1, 1, 0], uls: ['Ultimate, live leading: 1.35 G + 1.5 Q + 0.9 W', 1.35, 1.5, 0.9, 0], ulw: ['Ultimate, wind leading: 1.35 G + 1.05 Q + 1.5 W', 1.35, 1.05, 1.5, 0], eq: ['Seismic: 1.0 G + 0.3 Q + 1.0 E', 1, 0.3, 0, 1] };

  const P = { // parameters
    src: 'tower', box: [20, 20, 40], unit: 1, up: 'z', north: 0,
    dir: 180, vb: 10, terrain: 'III', temp: 25, alt: 8, cells: 350000, turb: true, domain: 1, average: 3,
    city: 'dhaka', lat: 23.81, lon: 90.41, tz: 6, salt: 8, period: 'year', m0: 1, d0: 1, m1: 12, d1: 31, h0: 0, h1: 24, cloud: 0, TL: 4, albedo: 0.2, grid: 14000, ground: true,
    combo: 'sls', live: 2, wsrc: 'en', seismic: 0.1, el: 15000
  };
  const V = { surf: 'p', slice: 'speed', hOn: true, hz: 1.5, vOn: false, flow: true, sol: 'Wh', fe: 'u', defo: 1 };
  let mode = 'wind', model = null, cache = {}, imported = null, studies = {}, job = null, T3 = null, epw = null;
  let runs = []; const res = { wind: null, solar: null, structure: null };

  /* ======================================================================
     Shell
     ====================================================================== */
  function build() {
    if ($('#lab-3d')) return;
    $('#lab').innerHTML = `
      <aside class="lab__side" aria-label="Simulation settings">
        <div class="lab__scroll">
          <div class="side-block"><button class="link-btn" id="lab-back">← Back</button>
            <h1 class="lab__title" id="lab-title"></h1>
            <div class="seg seg--full" role="tablist" aria-label="Analysis">${[['wind', 'Wind'], ['solar', 'Solar'], ['structure', 'Structure']].map(([k, l]) => `<button class="seg__btn" role="tab" data-mode="${k}">${l}</button>`).join('')}</div></div>
          <div class="side-block" id="lab-model"></div>
          <div id="lab-params"></div>
        </div>
        <div class="lab__run"><button class="btn btn--primary btn--lg" id="lab-run">Run</button><p class="hint" id="lab-status" role="status"></p><div class="meter"><span id="lab-bar"></span></div></div>
      </aside>
      <div class="lab__view"><div id="lab-3d"></div>
        <div class="lab__layers" id="lab-layers"></div>
        <div class="lab__legend" id="lab-legend" hidden></div>
        <div class="lab__tools"><button class="btn btn--sm" id="lab-fit">Reset view</button><button class="btn btn--sm" id="lab-png">Save image</button></div>
        <p class="lab__msg" id="lab-msg" hidden></p></div>
      <aside class="lab__out" id="lab-out" aria-label="Results"></aside>
      <input type="file" id="lab-file" accept=".json,.obj,.stl" hidden><input type="file" id="lab-epw" accept=".epw" hidden>`;
    const root = $('#lab');
    $('#lab-back').addEventListener('click', () => { if (DE.state.rows.length) DE.ui.showApp(); else DE.ui.showHome(); });
    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-mode]'); if (t) return L.open(t.dataset.mode);
      const b = e.target.closest('[data-v]'); if (b) { const [k, v] = b.dataset.v.split(':'); V[k] = v === 'toggle' ? !V[k] : v; layers(); return draw(); }
      const s = e.target.closest('[data-step]'); if (s) return pick(model.index + +s.dataset.step);
      if (e.target.closest('#lab-import')) $('#lab-file').click();
      if (e.target.closest('#lab-epw-btn')) $('#lab-epw').click();
      if (e.target.closest('#lab-epw-x')) { epw = null; stale(); params(); }
      if (e.target.closest('#lab-epw-wind')) { const w = prevailing(epw); P.dir = w.dir; P.vb = w.speed; stale(); params(); refreshWind(); }
      if (e.target.closest('#lab-csv')) DE.download('paramorph-simulations.csv', runsCSV(), 'text/csv');
    });
    root.addEventListener('input', onInput); root.addEventListener('change', onChange);
    $('#lab-run').addEventListener('click', () => (job ? cancel() : run()));
    $('#lab-fit').addEventListener('click', () => T3 && fit());
    $('#lab-png').addEventListener('click', () => { if (!T3) return; T3.renderer.render(T3.scene, T3.camera); T3.renderer.domElement.toBlob((b) => DE.download(`paramorph-${mode}.png`, b)); });
    $('#lab-file').addEventListener('change', (e) => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ''; });
    $('#lab-epw').addEventListener('change', async (e) => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { epw = SOL.parseEPW(await f.text()); Object.assign(P, { lat: epw.lat, lon: epw.lon, tz: epw.tz, salt: epw.alt, alt: epw.alt }); stale(); params(); DE.toast(`Weather file loaded: ${epw.city}`); } catch (err) { DE.toast(err.message, 5000); } });
    window.addEventListener('drop', (e) => { if ($('#lab').hidden) return; const f = Array.from((e.dataTransfer && e.dataTransfer.files) || []).find((x) => /\.(obj|stl|json)$/i.test(x.name)); if (f) { e.preventDefault(); e.stopImmediatePropagation(); importFile(f); } }, true);
  }

  L.hide = function () { if ($('#lab').hidden) return; cancel(); $('#lab').hidden = true; document.body.classList.remove('is-lab'); if (T3) T3.on = false; };
  L.open = async function (m, designId) {
    build(); if (job) cancel();
    mode = TITLES[m] ? m : 'wind'; if (!model && mode === 'structure') P.src = 'canopy';
    document.body.classList.remove('is-home'); document.body.classList.add('is-lab');
    ['#home', '#app', '#detail', '#ai-panel'].forEach((s) => { $(s).hidden = true; }); $('#lab').hidden = false; window.scrollTo(0, 0);
    try { const u = new URL(location.href); u.searchParams.set('lab', mode); history.replaceState(null, '', u); } catch (e) {}
    $('#lab-title').textContent = TITLES[mode]; document.title = TITLES[mode] + ' — Paramorph';
    $$('#lab [data-mode]').forEach((b) => { const on = b.dataset.mode === mode; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); });
    params(); layers(); output();
    try { await scene(); } catch (e) { return msg('3D view could not start: ' + e.message); }
    T3.on = true;
    if (designId != null) { P.src = 'study'; await load(designId - 1); } else if (!model) await load(); else draw();
  };
  DE.on('dataset', () => { studies.study = null; if (model && model.src === 'study') { model = null; res.wind = res.solar = res.structure = null; P.src = 'tower'; } });

  function msg(t) { const el = $('#lab-msg'); el.hidden = !t; el.textContent = t || ''; }
  function status(t, frac) { $('#lab-status').textContent = t || ''; $('#lab-bar').style.width = (frac || 0) * 100 + '%'; }

  /* ======================================================================
     Model
     ====================================================================== */
  async function studyRows(src) {
    if (src === 'study') return { name: DE.state.settings.studyInfo.name || DE.state.dataset.name || 'Study', rows: DE.state.rows.filter((r) => r.model), url: (p) => DE.resolve(p) };
    if (!studies[src]) { const [name, csv] = SAMPLES[src], base = new URL(csv, location.href).href; const d = DE.parseCSV(await DE.fetchText(base)); studies[src] = { name, rows: d.rows, url: (p) => new URL(p, base).href }; }
    return studies[src];
  }
  async function load(index) {
    const src = P.src; msg('Loading model…');
    try {
      let parts, name, count = 0, i = 0, key = '';
      if (src === 'box') { parts = [G.boxPart('Building', [[0, 0, 0, ...P.box]])]; name = `Box ${P.box.join(' × ')} m`; }
      else if (src === 'file') {
        if (!imported) throw new Error('Import a model first.');
        name = imported.name; parts = imported.parts.map((p) => ({ ...p, tris: Float32Array.from(p.tris, (v) => v) }));
        parts.forEach((p) => { const t = p.tris; for (let k = 0; k < t.length; k += 3) { const x = t[k] * P.unit, y = t[k + 1] * P.unit, z = t[k + 2] * P.unit; t[k] = x; t[k + 1] = P.up === 'y' ? -z : y; t[k + 2] = P.up === 'y' ? y : z; } });
      } else {
        const st = await studyRows(src); if (!st.rows.length) throw new Error('This study has no 3D models.');
        count = st.rows.length; i = index == null ? (SAMPLES[src] ? SAMPLES[src][2] : 0) : (index + count) % count;
        const r = st.rows[i]; name = `${st.name} · ${r.title || DE.util.designLabel(r.id)}`; key = st.url(r.model);
        if (!cache[key]) { const q = await fetch(key); if (!q.ok) throw new Error('Could not load ' + r.model); cache = { [key]: G.fromObject3D(new THREE.ObjectLoader().parse(await q.json()), THREE) }; }
        parts = cache[key].map((p) => ({ ...p, tris: p.tris.slice() }));
      }
      const solid = parts.filter((p) => !p.ground); if (!solid.length) throw new Error('The model holds no geometry.');
      const b = G.bounds(G.merge(solid)), cx = (b.lo[0] + b.hi[0]) / 2, cy = (b.lo[1] + b.hi[1]) / 2;
      solid.forEach((p) => { for (let k = 0; k < p.tris.length; k += 3) { p.tris[k] -= cx; p.tris[k + 1] -= cy; p.tris[k + 2] -= b.lo[2]; } G.orient(p.tris); });
      if (Math.max(...b.size) > 3000) DE.toast('This model is larger than 3 km. Check the units.', 5000);
      model = { src, name, parts: solid.map((p, k) => ({ ...p, on: true, ...material(src, k, p) })), index: i, count, size: b.size };
      res.wind = res.solar = res.structure = null; V.hz = Math.min(V.hz, b.size[2]); msg(''); modelUI(); params(); base(); fit(); layers(); output(); draw(); status('');
    } catch (e) {
      console.error(e);
      if (src !== 'box' && src !== 'file') { P.src = 'box'; await load(); DE.toast('That model could not be loaded, so a box is shown. ' + e.message, 6000); return; }
      msg(e.message); modelUI();
    }
  }
  const pick = (i) => { if (job) cancel(); load(i); };
  function material(src, k, p) { // sensible starting points for the samples
    const preset = { canopy: [['timber', 0.2], ['timber', 0.2], ['steel', 0.02]], tower: [['none', 0], ['concrete', 0], ['concrete', 0.4]], facade: [['concrete', 0], ['none', 0], ['aluminium', 0]] }[src];
    if (preset && preset[k]) return { mat: preset[k][0], t: preset[k][1], name: { canopy: ['Roof A', 'Roof B', 'Columns'], tower: ['Glazing', 'Slabs', 'Core'], facade: ['Frame', 'Glazing', 'Fins'] }[src][k] };
    return { mat: p.opacity < 0.9 ? 'none' : 'concrete', t: G.measure(p.tris).closed ? 0 : 0.2 };
  }
  async function importFile(f) {
    try {
      let parts; const n = f.name.toLowerCase();
      if (n.endsWith('.obj')) parts = G.parseOBJ(await f.text()); else if (n.endsWith('.stl')) parts = G.parseSTL(await f.arrayBuffer()); else { const j = JSON.parse(await f.text()); parts = G.fromObject3D(new THREE.ObjectLoader().parse(j), THREE); }
      if (!parts.length) throw new Error('No mesh found in that file. Export the model as a mesh.');
      imported = { name: f.name, parts }; P.src = 'file'; P.up = n.endsWith('.obj') ? 'y' : 'z'; { const m = Math.max(...G.bounds(G.merge(parts)).size); P.unit = m > 2000 ? 0.001 : 1; if (P.unit !== 1) DE.toast('Read as millimetres. Change the units under Model if that is wrong.', 5000); } if (job) cancel(); await load();
    } catch (e) { DE.toast('Import failed: ' + e.message, 6000); }
  }
  const tris = () => G.merge(model.parts.filter((p) => p.on));

  function modelUI() {
    const el = $('#lab-model'), hasStudy = DE.state.rows.some((r) => r.model);
    const opts = [...(hasStudy ? [['study', 'Open study']] : []), ['tower', 'Twisting Tower'], ['canopy', 'Wave Canopy'], ['facade', 'Louvred Facade'], ['box', 'Box, your dimensions'], ...(imported ? [['file', imported.name]] : [])];
    el.innerHTML = `<div class="side-block__row"><p class="eyebrow">Model</p><button class="link-btn" id="lab-import">Import OBJ, STL, JSON</button></div>
      ${sel('src', '', opts)}
      ${model && model.count ? `<div class="lab__step"><button class="icon-btn icon-btn--round" data-step="-1" aria-label="Previous design">‹</button><span>${esc(model.name.split(' · ').pop())} <small>${model.index + 1} / ${model.count}</small></span><button class="icon-btn icon-btn--round" data-step="1" aria-label="Next design">›</button></div>` : ''}
      ${P.src === 'box' ? `<div class="lab__3">${['Width', 'Depth', 'Height'].map((l, i) => `<label class="lf"><span>${l} <i>m</i></span><input class="input" type="number" min="1" max="800" step="1" data-box="${i}" value="${P.box[i]}"></label>`).join('')}</div>` : ''}
      ${P.src === 'file' ? `<div class="lab__3 lab__3--2">${sel('unit', 'Units', [[1, 'Metres'], [0.001, 'Millimetres'], [0.01, 'Centimetres'], [0.3048, 'Feet'], [0.0254, 'Inches']])}${sel('up', 'Up axis', [['z', 'Z up'], ['y', 'Y up']])}</div>` : ''}
      ${model ? `<p class="hint">${model.size.map((v) => n1(v)).join(' × ')} m · north is +Y</p>` : ''}
      ${model && model.parts.length > 1 && mode !== 'structure' ? `<details class="lab__more"><summary>Parts included</summary>${model.parts.map((p, i) => `<label class="axis-toggle"><input type="checkbox" data-part="${i}" ${p.on ? 'checked' : ''}><span>${esc(p.name)}</span></label>`).join('')}</details>` : ''}`;
  }

  /* ======================================================================
     Controls
     ====================================================================== */
  function num(k, label, unit, min, max, step, hint = '') { return `<div class="lf"><label for="p-${k}"><span>${label}</span></label><span class="lf__v"><input type="number" id="p-${k}" data-p="${k}" min="${min}" max="${max}" step="${step}" value="${P[k]}"><i>${unit}</i></span><input type="range" data-p="${k}" min="${min}" max="${max}" step="${step}" value="${P[k]}" aria-label="${label}">${hint ? `<p class="hint">${hint}</p>` : ''}</div>`; }
  function sel(k, label, opts) { return `<div class="lf">${label ? `<span>${label}</span>` : ''}<select class="select" data-p="${k}" aria-label="${label || 'Model'}">${opts.map(([v, l]) => `<option value="${v}"${String(P[k]) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`; }
  const chk = (k, label) => `<label class="switch"><input type="checkbox" data-p="${k}" ${P[k] ? 'checked' : ''}><span class="switch__track"></span><span class="switch__label">${label}</span></label>`;
  const card = (d) => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(d / 22.5) % 16];

  function dial() {
    const t = Array.from({ length: 36 }, (_, i) => `<line x1="0" y1="-44" x2="0" y2="${i % 9 ? -41 : -37}" transform="rotate(${i * 10})"/>`).join('');
    return `<div class="dial"><svg viewBox="-60 -60 120 120" id="dial" role="slider" tabindex="0" aria-label="Wind direction" aria-valuemin="0" aria-valuemax="359" aria-valuenow="${P.dir}"><circle r="46"/>${t}
      ${[['N', 0, -50], ['E', 53, 3], ['S', 0, 57], ['W', -53, 3]].map(([l, x, y]) => `<text x="${x}" y="${y}">${l}</text>`).join('')}<rect x="-6" y="-6" width="12" height="12" class="dial__b"/><g id="dial-n" transform="rotate(${P.dir})"><path d="M0 -12V-34"/><path d="M-5 -19L0 -12L5 -19"/><circle cy="-37" r="5"/></g></svg>
      <div><p class="dial__v"><b id="dial-v">${P.dir}°</b><span id="dial-c">from ${card(P.dir)}</span></p><input class="input" type="number" data-p="dir" min="0" max="359" step="1" value="${P.dir}" aria-label="Wind direction in degrees"><p class="hint">Drag the handle to where the wind comes from</p></div></div>`;
  }

  function params() {
    modelUI(); const el = $('#lab-params'), sec = (t, h) => `<div class="side-block"><p class="eyebrow">${t}</p>${h}</div>`;
    const site = sel('terrain', 'Terrain', Object.entries(W.TERRAIN).map(([k, t]) => [k, t.label]));
    if (mode === 'wind') {
      el.innerHTML = sec('Wind', dial() + num('vb', 'Wind speed', 'm/s', 1, 70, 0.5, '10-minute mean at 10 m above open country, as in weather data and wind codes') + (epw ? `<button class="btn btn--sm" id="lab-epw-wind">Use prevailing wind, ${esc(epw.city)}</button>` : '')) +
        sec('Site', site + num('temp', 'Air temperature', '°C', -20, 50, 1) + num('alt', 'Altitude', 'm', 0, 4000, 1) + `<p class="hint" id="lab-air"></p>`) +
        sec('Accuracy', sel('cells', 'Mesh', [[120000, 'Fast · 120 000 cells'], [350000, 'Standard · 350 000 cells'], [900000, 'Fine · 900 000 cells'], [2000000, 'Very fine · 2 million cells']]) + sel('domain', 'Domain size', [[1, 'Compact'], [1.5, 'Large, lower blockage']]) + sel('average', 'Averaging time', [[2, 'Short'], [3, 'Standard'], [6, 'Long, steadier means']]) + chk('turb', 'Turbulent inflow'));
      air(); bindDial();
    } else if (mode === 'solar') {
      el.innerHTML = sec('Place', (epw ? `<div class="pill"><span>${esc(epw.city)} · EPW</span><button id="lab-epw-x" aria-label="Remove weather file">×</button></div>` : sel('city', 'City', [...Object.entries(CITIES).map(([k, c]) => [k, c[0]]), ['custom', 'Custom location']])) +
        `<div class="lab__3">${[['lat', 'Latitude'], ['lon', 'Longitude'], ['tz', 'UTC +']].map(([k, l]) => `<label class="lf"><span>${l}</span><input class="input" type="number" step="any" data-p="${k}" value="${P[k]}"></label>`).join('')}</div>`) +
        sec('Period', sel('period', '', Object.entries(PERIODS).map(([k, p]) => [k, p[0]])) + (P.period === 'custom' ? `<div class="lab__3 lab__3--4">${[['m0', 'From month', 12], ['d0', 'Day', 31], ['m1', 'To month', 12], ['d1', 'Day', 31]].map(([k, l, m]) => `<label class="lf"><span>${l}</span><input class="input" type="number" min="1" max="${m}" data-p="${k}" value="${P[k]}"></label>`).join('')}</div>` : '') + num('h0', 'From hour', 'h', 0, 23, 1) + num('h1', 'To hour', 'h', 1, 24, 1)) +
        sec('Sky', `<button class="btn btn--sm" id="lab-epw-btn">${epw ? 'Change weather file' : 'Load EPW weather file'}</button>` + (epw ? '<p class="hint">Measured direct and diffuse radiation from the file is used.</p>' : '<p class="hint">Without a weather file the sky is a clear-sky model. Real annual totals are lower, above all in the monsoon.</p>' + num('cloud', 'Cloud cover', '', 0, 1, 0.05) + num('TL', 'Haze, Linke turbidity', '', 2, 7, 0.1)) + num('albedo', 'Ground reflectance', '', 0, 0.8, 0.05)) +
        sec('Accuracy', sel('grid', 'Analysis points', [[6000, 'Fast · 6 000'], [14000, 'Standard · 14 000'], [40000, 'Fine · 40 000']]) + chk('ground', 'Include the ground'));
    } else {
      const les = res.wind && !res.wind.live;
      if (P.wsrc === 'les' && !les) P.wsrc = 'en';
      el.innerHTML = sec('Materials', (model ? model.parts : []).map((p, i) => `<div class="lab__part"><span title="${esc(p.name)}">${esc(p.name)}</span><select class="select" data-mat="${i}" aria-label="Material of ${esc(p.name)}">${Object.entries(FE.MATERIALS).map(([k, m]) => `<option value="${k}"${p.mat === k ? ' selected' : ''}>${m.label}</option>`).join('')}</select>${p.mat !== 'none' ? `<label>Thickness <input type="number" min="0" step="0.01" data-t="${i}" value="${p.t || ''}" placeholder="solid"> m</label>` : ''}</div>`).join('') + '<p class="hint">Leave thickness empty for solid parts. Set it for hollow or surface geometry.</p>') +
        sec('Loads', sel('combo', 'Combination', Object.entries(COMBOS).map(([k, c]) => [k, c[0]])) + num('live', 'Live load on top faces', 'kN/m²', 0, 10, 0.25) +
          (P.combo === 'eq' ? num('seismic', 'Seismic coefficient', 'g', 0, 0.6, 0.01, 'Static horizontal force as a share of the weight') + num('dir', 'Direction, from', '°', 0, 359, 1)
            : sel('wsrc', 'Wind load', [['none', 'None'], ['en', 'Eurocode pressures'], ...(les ? [['les', `Wind simulation, from ${res.wind.r.dir}°`]] : [])]) + (P.wsrc === 'none' ? '' : num('vb', 'Wind speed', 'm/s', 1, 70, 0.5) + (P.wsrc === 'en' ? num('dir', 'Wind from', '°', 0, 359, 1) + site : '')) + (les ? '' : '<p class="hint">Run the wind simulation first to use its loads here.</p>'))) +
        sec('Accuracy', sel('el', 'Mesh', [[6000, 'Fast · 6 000 elements'], [15000, 'Standard · 15 000 elements'], [40000, 'Fine · 40 000 elements']]) + '<p class="hint">The model is fixed to the ground where it touches it.</p>');
    }
  }
  function air() { const el = $('#lab-air'); if (el) el.textContent = `Air density ${W.airDensity(P.temp, P.alt).toFixed(3)} kg/m³`; }
  function bindDial() {
    const d = $('#dial'); if (!d) return;
    const set = (v) => { P.dir = Math.round((v + 360) % 360) % 360; syncDial(); stale(); arrow(); };
    const mv = (e) => { const b = d.getBoundingClientRect(); let a = Math.atan2(e.clientX - b.left - b.width / 2, -(e.clientY - b.top - b.height / 2)) / rad; if (!e.shiftKey) a = Math.round(a / 5) * 5; set(a); };
    d.addEventListener('pointerdown', (e) => { d.setPointerCapture(e.pointerId); mv(e); d.onpointermove = mv; }); d.addEventListener('pointerup', () => { d.onpointermove = null; });
    d.addEventListener('keydown', (e) => { const s = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key]; if (s) { e.preventDefault(); set(P.dir + s); } });
  }
  function syncDial() { const n = $('#dial-n'); if (!n) return; n.setAttribute('transform', `rotate(${P.dir})`); $('#dial-v').textContent = P.dir + '°'; $('#dial-c').textContent = 'from ' + card(P.dir); $('#dial').setAttribute('aria-valuenow', P.dir); $$('#lab [data-p="dir"]').forEach((i) => { if (i !== document.activeElement) i.value = P.dir; }); }
  const TEXT = new Set(['src', 'up', 'terrain', 'city', 'period', 'combo', 'wsrc']);

  function onInput(e) {
    const k = e.target.dataset.p; if (e.target.dataset.view) { V[e.target.dataset.view] = +e.target.value; const o = $('#lab-' + e.target.dataset.view); if (o) o.textContent = viewLabel(e.target.dataset.view); return draw(true); }
    if (!k || e.target.tagName === 'SELECT' || e.target.type === 'checkbox') return;
    if (e.target.value === '' || !isFinite(+e.target.value)) return;
    P[k] = e.target.type === 'number' && e.target.min !== '' ? clamp(+e.target.value, +e.target.min, +e.target.max) : +e.target.value;
    $$(`#lab [data-p="${k}"]`).forEach((i) => { if (i !== e.target) i.value = P[k]; });
    if (k === 'dir') { syncDial(); arrow(); } if (k === 'temp' || k === 'alt') air();
    if (['lat', 'lon', 'tz'].includes(k) && !epw) P.city = 'custom';
    if (mode === 'wind' && ['vb', 'temp', 'alt'].includes(k)) refreshWind(); else stale();
  }
  function onChange(e) {
    const t = e.target, k = t.dataset.p;
    if (t.dataset.box) { P.box[+t.dataset.box] = clamp(+t.value || 1, 1, 800); return load(); }
    if (t.dataset.part) { model.parts[+t.dataset.part].on = t.checked; res.wind = res.solar = res.structure = null; base(); output(); return draw(); }
    if (t.dataset.mat) { model.parts[+t.dataset.mat].mat = t.value; stale(); return params(); }
    if (t.dataset.t) { model.parts[+t.dataset.t].t = Math.max(0, +t.value || 0); return stale(); }
    if (!k) return;
    if (t.type === 'number' || t.type === 'range') { t.value = P[k]; if (k === 'lat' || k === 'lon') params(); return; }
    P[k] = t.type === 'checkbox' ? t.checked : TEXT.has(k) ? t.value : +t.value;
    if (k === 'src') { if (job) cancel(); return load(); } if (k === 'unit' || k === 'up') return load();
    if (k === 'city' && CITIES[P.city]) { const c = CITIES[P.city]; Object.assign(P, { lat: c[1], lon: c[2], tz: c[3], salt: c[4] }); }
    if (k === 'period' && PERIODS[P.period].length > 1) { const p = PERIODS[P.period]; Object.assign(P, { m0: p[1], d0: p[2], m1: p[3], d1: p[4] }); }
    stale(); if (['city', 'period', 'combo', 'wsrc'].includes(k)) params();
  }
  function stale() { if (res[mode] && !job) { res[mode].stale = true; status('Settings changed. Run again to update the results.'); } }
  function prevailing(w) { const n = new Array(16).fill(0), s = new Array(16).fill(0); w.rows.forEach((r) => { if (r.ws > 0.5) { const k = Math.round(r.wd / 22.5) % 16; n[k]++; s[k] += r.ws; } }); const k = n.indexOf(Math.max(...n)); return { dir: Math.round(k * 22.5) % 360, speed: Math.max(1, Math.round((s[k] / n[k]) * 2) / 2) }; }

  /* ======================================================================
     Runs
     ====================================================================== */
  function cancel() { if (!job) return; job.stop && job.stop(); job = null; if (res.wind && res.wind.live) { res.wind = null; draw(); output(); } $('#lab-run').textContent = 'Run'; status('Stopped.'); }
  function finish(t) { job = null; $('#lab-run').textContent = 'Run'; status(t, 1); setTimeout(() => { if (!job && $('#lab-bar')) $('#lab-bar').style.width = 0; }, 900); }
  function fail(m) { job = null; $('#lab-run').textContent = 'Run'; status(m); DE.toast(m, 6000); }
  const clock = (s) => (s < 90 ? Math.ceil(s) + ' s' : Math.ceil(s / 60) + ' min');

  function run() {
    if (!model) return; const t = tris(); if (!t.length) return DE.toast('Include at least one part.');
    job = {}; $('#lab-run').textContent = 'Stop'; status('Preparing the mesh…', 0.01);
    setTimeout(() => { if (!job) return; try { ({ wind: runWind, solar: runSolar, structure: runFE })[mode](t); } catch (e) { console.error(e); fail(e.message); } }, 30);
  }

  function runWind(t) {
    const dom = W.prepare(t, { dir: P.dir, north: P.north, cells: P.cells, domain: P.domain }), wind = { dom, live: true, geo: null };
    if (dom.nx * dom.ny * dom.nz > 4e6) throw new Error('This model needs too many cells. Choose a coarser mesh.');
    res.wind = wind; arrow(); let shown = false;
    job = W.run(dom, { dir: P.dir, terrain: P.terrain, turbulence: P.turb, average: P.average, workers: CORES }, {
      progress: (p) => { const left = p.elapsed / p.frac * (1 - p.frac); status(`${p.averaging ? 'Averaging' : 'Flow developing'} · ${clock(left)} left`, p.frac); if (p.live) { const k = 1 / p.UH; for (let a = 0; a < 3; a++) for (let i = 0, A = p.live[a]; i < A.length; i++) A[i] *= k; wind.f = p.live; wind.crH = W.cr(dom.H, W.TERRAIN[P.terrain]); if (!shown) { shown = true; layers(); } draw(true); } },
      error: (e) => { res.wind = null; fail(e); draw(); },
      done: (r) => { Object.assign(wind, { live: false, r, f: [r.u, r.v, r.w], crH: r.crH }); wind.geo = surface(wind); log(); finish(`Done in ${clock(r.elapsed)}`); layers(); output(); draw(); }
    });
  }
  const rho = () => W.airDensity(P.temp, P.alt);
  function refreshWind() { if (!res.wind || res.wind.live) return; if (runs[0] && runs[0].kind === 'wind' && runs[0].id === res.wind.id) runs[0] = windRow(); output(); layers(); draw(true); }

  function runSolar(t) {
    const o = { lat: P.lat, lon: P.lon, tz: P.tz, alt: P.salt, TL: P.TL, cloud: P.cloud, m0: P.m0, d0: P.d0, m1: P.m1, d1: P.d1, h0: P.h0, h1: P.h1, epw }, per = SOL.period(o);
    if (!per.suns.length) throw new Error('The sun is below the horizon for the whole period.');
    const size = Math.max(...model.size), A = G.measure(t).area, edge = Math.max(Math.sqrt(A / (P.grid * 0.7) * 4), size / 400);
    let all = G.refine(t, edge, P.grid * 2); const nModel = all.length / 9;
    if (P.ground) { // square ground patch around the model
      const R = Math.max(model.size[0], model.size[1]) * 0.6 + Math.min(model.size[2] * 1.2, size), m = Math.round(Math.sqrt(P.grid * 0.35 / 2)), s = 2 * R / m, g = [];
      for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) { const x = -R + i * s, y = -R + j * s; g.push(x, y, 0, x + s, y, 0, x + s, y + s, 0, x, y, 0, x + s, y + s, 0, x, y + s, 0); }
      const b = new Float32Array(all.length + g.length); b.set(all); b.set(g, all.length); all = b;
    }
    const f = G.faces(all), eps = size * 2e-4;
    const closed = model.src !== 'file' && model.parts.filter((p) => p.on).every((p) => G.measure(p.tris).closed);
    job = SOL.run(t, f, per, { workers: CORES, albedo: P.albedo, eps, twoSided: !closed }, {
      progress: (p) => status('Tracing sun and sky rays…', p), error: fail,
      done: (r) => { res.solar = { r, per, f, tris: all, nModel, lat: P.lat, label: epw ? epw.city + ' EPW' : 'clear-sky model' }; log(); finish('Done'); layers(); output(); draw(); }
    });
  }

  function runFE() {
    const c = COMBOS[P.combo], v = FE.mesh(model.parts.filter((p) => p.mat !== 'none').map((p) => ({ ...p })), P.el), T = W.TERRAIN[P.terrain], a = -Math.sin(P.dir * rad), b = -Math.cos(P.dir * rad);
    const ld = { self: true, live: P.live * 1000 * c[2], seismic: c[4] ? P.seismic : 0, dir: [a, b] };
    if (c[3] && P.wsrc === 'en') { const q = (z) => { const zz = Math.max(z, T.zmin), Iv = 1 / Math.log(zz / T.z0), vm = P.vb * W.kr(T) * Math.log(zz / T.z0); return (1 + 7 * Iv) * 0.5 * rho() * vm * vm * c[3]; }; ld.wind = (z, k) => q(z) * (k < 0 ? -0.8 * k : -0.5 * k) - q(z) * 0.8 * Math.max(0, 1 - Math.abs(k) * 2); }
    if (c[3] && P.wsrc === 'les') { const w = res.wind, p = W.physical(w.r, w.dom, P.vb, rho()), k = p.qp * p.A * c[3], ca = Math.cos(-w.dom.ang), sa = Math.sin(-w.dom.ang); ld.layers = w.r.layers.map(([z, x, y]) => [z, (x * ca - y * sa) * k, (x * sa + y * ca) * k]); }
    const built = FE.loads(v, ld), F = built.F, tot = built.tot;
    if (c[1] !== 1) { const only = FE.loads(v, { self: true }).F; for (let i = 0; i < F.length; i++) F[i] += (c[1] - 1) * only[i]; }
    job = FE.run(v, F, { tol: 1e-5 }, { progress: (m) => status(`Solving · iteration ${n1(m.it, 0)}`, clamp(Math.log10(1 / m.res) / 5, 0.03, 0.98)), error: fail, done: (r) => {
      if (!r.ok) return fail('The structure did not reach equilibrium. Parts may be connected too loosely; try a finer mesh or thicker members.');
      res.structure = { v, r, tot, gG: c[1], combo: c[0], wind: P.wsrc !== 'none' && c[3] ? P.wsrc : null }; summarizeFE(res.structure); log(); finish('Done'); V.defo = 1; layers(); output(); draw(); } });
  }
  function summarizeFE(s) {
    const { v, r } = s; let u = 0, side = 0, down = 0, top = 0;
    const SY = v.nz + 1; for (let i = 0; i < r.U.length; i += 3) { const a = r.U[i], b = r.U[i + 1], c = r.U[i + 2], h = Math.hypot(a, b); u = Math.max(u, Math.hypot(h, c)); side = Math.max(side, h); down = Math.max(down, -c); if ((i / 3) % SY >= v.nz - 2) top = Math.max(top, h); }
    const util = new Float32Array(r.vm.length), by = v.parts.map(() => []); r.el.forEach((c, j) => { const p = v.mat[c], M = FE.MATERIALS[v.parts[p].mat]; util[j] = r.vm[j] * M.gM / M.f; by[p].push(j); });
    const pct = (a, q) => { const b = Float32Array.from(a).sort(); return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * q))] : 0; };
    Object.assign(s, { u, side, down, top, util, vm99: pct(r.vm, 0.99), vmMax: pct(r.vm, 1), parts: v.parts.map((p, i) => ({ name: p.name, mat: FE.MATERIALS[p.mat].label, util: pct(by[i].map((j) => util[j]), 0.99), n: by[i].length })).filter((p) => p.n) });
  }

  /* ---------------- run log ---------------- */
  const windRow = () => { const w = res.wind, p = W.physical(w.r, w.dom, P.vb, rho()), q = ped(w); return { id: w.id, kind: 'wind', model: model.name, setup: `${w.r.dir}° ${card(w.r.dir)}, ${P.vb} m/s, terrain ${w.r.terrain}`, a: ['Drag', p.Fx / 1000, 'kN'], b: ['Cd', w.r.Cf[0], ''], c: ['Max street wind', q.max, 'm/s'] }; };
  function log() {
    const id = Date.now(); res[mode].id = id; let row;
    if (mode === 'wind') row = windRow();
    if (mode === 'solar') { const s = solStats(); row = { id, kind: 'solar', model: model.name, setup: `${PERIODS[P.period][0]}, ${res.solar.label}`, a: ['Mean', s.avg, 'kWh/m²'], b: ['Total', s.total / 1000, 'MWh'], c: ['Peak', s.max, 'kWh/m²'] }; }
    if (mode === 'structure') { const s = res.structure; row = { id, kind: 'structure', model: model.name, setup: s.combo.split(':')[0] + (s.wind ? `, wind ${P.vb} m/s` : ''), a: ['Max displacement', s.u * 1000, 'mm'], b: ['Stress, 99 %', s.vm99 / 1e6, 'MPa'], c: ['Utilisation', Math.max(...s.parts.map((p) => p.util)) * 100, '%'] }; }
    runs.unshift(row);
  }
  const runsCSV = () => d3.csvFormat(runs.map((r) => ({ analysis: r.kind, model: r.model, setup: r.setup, ...Object.fromEntries([r.a, r.b, r.c].map(([l, v, u], i) => [[`result_${i + 1}`, `${l}${u ? ` [${u}]` : ''}`], [`value_${i + 1}`, +v.toPrecision(5)]]).flat()) })));

  /* ======================================================================
     Field sampling
     ====================================================================== */
  function sampler(dom, A, skipNaN) { // trilinear, solid cells left out
    const { nx, ny, nz, h, cells } = dom;
    return (x, y, z) => {
      const a = clamp(x / h - 0.5, 0, nx - 1.001), b = clamp(y / h - 0.5, 0, ny - 1.001), c = clamp(z / h - 0.5, 0, nz - 1.001), i = a | 0, j = b | 0, k = c | 0, fx = a - i, fy = b - j, fz = c - k; let s = 0, w = 0;
      for (let q = 0; q < 8; q++) { const id = ((i + (q & 1)) * ny + j + ((q >> 1) & 1)) * nz + k + (q >> 2); if (cells[id]) continue; const t = (q & 1 ? fx : 1 - fx) * (q & 2 ? fy : 1 - fy) * (q & 4 ? fz : 1 - fz); s += t * A[id]; w += t; }
      return w > 0.02 ? s / w : NaN;
    };
  }
  function surface(w) { // pressure coefficient on the refined model surface, in the wind frame
    const { dom, r } = w, t = G.refine(dom.tris, dom.h * 1.3, 70000), f = G.faces(t), cp = sampler(dom, r.cp), out = new Float32Array(t.length / 3); let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < f.n; i++) {
      let s = 0; const at = (d, k = 3) => { const q = k === 3 ? [f.c[i * 3], f.c[i * 3 + 1], f.c[i * 3 + 2]] : [t[i * 9 + k * 3], t[i * 9 + k * 3 + 1], t[i * 9 + k * 3 + 2]]; return cp(q[0] + f.nn[i * 3] * d, q[1] + f.nn[i * 3 + 1] * d, Math.max(0.05, q[2] + f.nn[i * 3 + 2] * d)); };
      for (const d of [0.8, 1.3, 1.8, -0.8, -1.3, -1.8]) if (isFinite(at(d * dom.h))) { s = d * dom.h; break; }
      for (let k = 0; k < 3; k++) { let v = s ? at(s, k) : NaN; if (!isFinite(v) && s) v = at(s); out[i * 3 + k] = v; if (isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    }
    return { t, f, cp: out, lo, hi };
  }
  /** Mean speed ratio on a horizontal plane; below the first cell centre the log law takes over. */
  function plane(w, z) {
    const { dom } = w, { nx, ny, nz, h, cells } = dom, z0 = W.TERRAIN[w.r ? w.r.terrain : P.terrain].z0, c = Math.max(0, z / h - 0.5), k = Math.min(nz - 2, Math.floor(c)), f = clamp(c - k, 0, 1);
    const s = z < h / 2 ? Math.log((z + z0) / z0) / Math.log((h / 2 + z0) / z0) : 1, m = new Float32Array(nx * ny), sd = new Float32Array(nx * ny), [U, Vv, Ww] = w.f;
    for (let i = 0; i < nx * ny; i++) { const a = i * nz + k; if (cells[z < h ? i * nz : a + (f > 0.5 ? 1 : 0)]) { m[i] = NaN; continue; } const sp = (q) => Math.hypot(U[q], Vv[q], Ww[q]); m[i] = s * ((1 - f) * sp(a) + f * sp(a + 1)); if (w.r) sd[i] = s * ((1 - f) * w.r.sd[a] + f * w.r.sd[a + 1]); }
    return { m, sd };
  }
  function ped(w) { // street-level statistics within one building height of the model
    const { dom } = w, { nx, ny, h } = dom, p = plane(w, 1.5), UH = P.vb * w.crH, x0 = dom.base[0], y0 = dom.base[1], R = Math.max(dom.D, dom.B) / 2 + Math.max(dom.H, 5); let max = 0, n = 0, over = 0, sum = 0; const band = new Array(W.COMFORT.length).fill(0);
    for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) { const v = p.m[x * ny + y]; if (!isFinite(v) || Math.hypot((x + 0.5) * h - x0, (y + 0.5) * h - y0) > R) continue; const g = Math.max(v, (v + 3 * p.sd[x * ny + y]) / 1.85) * UH; n++; sum += v * UH; max = Math.max(max, v * UH); band[W.COMFORT.findIndex((c) => g <= c[0])]++; if (v * UH > 5) over++; }
    const free = P.vb * W.cr(1.5, W.TERRAIN[w.r.terrain]); return { max, mean: sum / n, over: over / n, band: band.map((b) => b / n), free, amp: max / free };
  }
  function solStats() {
    const { r, f, nModel, per } = res.solar, or = { Roof: [0, 0], North: [0, 0], East: [0, 0], South: [0, 0], West: [0, 0], Ground: [0, 0] }; let total = 0, area = 0, max = 0, hrs = 0; const buried = per.ghi * 0.005; // faces enclosed by other parts do not count
    for (let i = 0; i < f.n; i++) { if (r.Wh[i] < buried) continue; const v = r.Wh[i] / 1000, a = f.a[i], sd = r.side[i], x = f.nn[i * 3] * sd, y = f.nn[i * 3 + 1] * sd, z = f.nn[i * 3 + 2] * sd; let k; if (i >= nModel) k = 'Ground'; else { total += v * a; area += a; hrs += r.hrs[i] * a; max = Math.max(max, v); if (z > 0.7) k = 'Roof'; else if (z < -0.7) continue; else k = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'East' : 'West') : y > 0 ? 'North' : 'South'; } or[k][0] += v * a; or[k][1] += a; }
    return { total, area, avg: total / (area || 1), max, hrs: hrs / (area || 1), days: per.days, or: Object.entries(or).filter((o) => o[1][1] > 0).map(([k, [e, a]]) => [k, e / a]) };
  }

  /* ======================================================================
     3D view (three.js r70, shared with the design viewer)
     ====================================================================== */
  async function scene() {
    if (T3) return; await DE.viewer3d.ensure();
    const host = $('#lab-3d'), renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); renderer.setClearColor(0, 0); host.appendChild(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 10000); camera.up.set(0, 0, 1); const controls = new THREE.OrbitControls(camera, renderer.domElement); controls.maxPolarAngle = Math.PI * 0.499;
    const sc = new THREE.Scene(), g = {}; ['base', 'anl', 'wind', 'aux'].forEach((k) => { g[k] = new THREE.Group(); sc.add(g[k]); });
    sc.add(new THREE.AmbientLight(0x9a9a9a)); const a = new THREE.DirectionalLight(0xffffff, 0.6); a.position.set(1, -2, 3); sc.add(a); const b = new THREE.DirectionalLight(0xffffff, 0.25); b.position.set(-2, 1, 1); sc.add(b);
    T3 = { renderer, camera, controls, scene: sc, g, on: true, parts: null };
    const size = () => { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }; size(); new ResizeObserver(size).observe(host);
    const loop = () => { requestAnimationFrame(loop); if (T3.on && !$('#lab').hidden) { controls.update(); flowStep(); renderer.render(sc, camera); } }; loop();
    let last = 0; host.addEventListener('pointermove', (e) => { const n = performance.now(); if (n - last < 50 || e.buttons) return; last = n; probe(e); }); host.addEventListener('pointerleave', () => { $('#tooltip').hidden = true; });
  }
  const clear = (g) => { g.children.slice().forEach((c) => { g.remove(c); c.geometry && c.geometry.dispose(); c.material && c.material.map && c.material.map.dispose(); c.material && c.material.dispose(); }); };
  const geom = (pos, col) => { const b = new THREE.BufferGeometry(); b.addAttribute('position', new THREE.BufferAttribute(pos, 3)); if (col) b.addAttribute('color', new THREE.BufferAttribute(col, 3)); return b; };
  function normals(b, t) { const f = G.faces(t), n = new Float32Array(t.length); for (let i = 0; i < f.n; i++) for (let k = 0; k < 9; k++) n[i * 9 + k] = f.nn[i * 3 + (k % 3)]; b.addAttribute('normal', new THREE.BufferAttribute(n, 3)); return b; }
  function edges(t) { // feature edges only
    if (t.length > 9 * 60000) return new Float32Array(0);
    const f = G.faces(t), m = new Map(), q = 1000, key = (i) => Math.round(t[i] * q) + ',' + Math.round(t[i + 1] * q) + ',' + Math.round(t[i + 2] * q), out = [];
    for (let i = 0; i < f.n; i++) for (let e = 0; e < 3; e++) { const a = i * 9 + e * 3, b = i * 9 + ((e + 1) % 3) * 3, ka = key(a), kb = key(b), k = ka < kb ? ka + '|' + kb : kb + '|' + ka, o = m.get(k); if (!o) m.set(k, { a, b, i, n: 1 }); else { o.n++; const d = f.nn[o.i * 3] * f.nn[i * 3] + f.nn[o.i * 3 + 1] * f.nn[i * 3 + 1] + f.nn[o.i * 3 + 2] * f.nn[i * 3 + 2]; o.flat = Math.abs(d) > 0.9; } }
    m.forEach((o) => { if (o.n === 1 || !o.flat) out.push(t[o.a], t[o.a + 1], t[o.a + 2], t[o.b], t[o.b + 1], t[o.b + 2]); }); return Float32Array.from(out);
  }
  function lines(pos, color, opacity, col) { const l = new THREE.Line(geom(pos, col), new THREE.LineBasicMaterial({ color, transparent: true, opacity, vertexColors: col ? THREE.VertexColors : THREE.NoColors }), THREE.LinePieces); return l; }
  function base() {
    if (!T3) return; clear(T3.g.base);
    model.parts.filter((p) => p.on).forEach((p) => {
      const o = p.opacity < 0.95; T3.g.base.add(new THREE.Mesh(normals(geom(p.tris), p.tris), new THREE.MeshLambertMaterial({ color: p.color, ambient: p.color, side: THREE.DoubleSide, transparent: o, opacity: p.opacity, depthWrite: !o, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
      const e = edges(p.tris); if (e.length) T3.g.base.add(lines(e, 0x2a2a28, 0.35));
    });
  }
  function fit() { const s = model.size, r = Math.max(s[0], s[1], s[2] * 1.1), c = T3.controls; c.target.set(0, 0, s[2] * 0.42); T3.camera.position.set(r * 1.7, -r * 2.3, s[2] * 0.5 + r * 1.15); T3.camera.near = r / 200; T3.camera.far = r * 200; T3.camera.updateProjectionMatrix(); c.update(); }

  function arrow() { // ground grid, north mark and wind arrow
    if (!T3 || !model) return; clear(T3.g.aux); const s = Math.max(model.size[0], model.size[1], model.size[2] * 0.6), R = s * 1.15, ink = DE.isDark() ? 0xededea : 0x111111, p = [], step = Math.pow(10, Math.floor(Math.log10(R)));
    const big = Math.ceil(R / step) * step; for (let v = -big; v <= big + 1e-6; v += step) p.push(v, -big, 0, v, big, 0, -big, v, 0, big, v, 0);
    if (!(mode === 'solar' && res.solar && P.ground) && !(mode === 'wind' && V.hOn && res.wind && res.wind.f)) T3.g.aux.add(lines(Float32Array.from(p), ink, 0.1));
    const n = big * 1.06, k = R * 0.05; T3.g.aux.add(lines(Float32Array.from([0, n, 0, 0, n + k * 2.4, 0, -k * 0.6, n + k * 1.5, 0, 0, n + k * 2.4, 0, k * 0.6, n + k * 1.5, 0, 0, n + k * 2.4, 0, -k * 0.5, n + k * 2.9, 0, -k * 0.5, n + k * 4.3, 0, -k * 0.5, n + k * 4.3, 0, k * 0.5, n + k * 2.9, 0, k * 0.5, n + k * 2.9, 0, k * 0.5, n + k * 4.3, 0]), ink, 0.6));
    if (mode === 'wind' || (mode === 'structure' && ((P.wsrc !== 'none' && COMBOS[P.combo][3]) || P.combo === 'eq'))) {
      const d = [Math.sin(P.dir * rad), Math.cos(P.dir * rad)], o = [-d[1], d[0]], a = [], z = Math.max(model.size[2] * 0.5, 1), l = s * 0.4;
      for (const off of [-0.18, 0, 0.18]) { const c = (t, w) => [d[0] * t + o[0] * (off * R + w), d[1] * t + o[1] * (off * R + w), z], e = Math.abs(d[0]) * model.size[0] / 2 + Math.abs(d[1]) * model.size[1] / 2 + s * 0.18; a.push(...c(e + l, 0), ...c(e, 0), ...c(e + l * 0.18, l * 0.1), ...c(e, 0), ...c(e + l * 0.18, -l * 0.1), ...c(e, 0)); }
      T3.g.aux.add(lines(Float32Array.from(a), 0xff4f00, 1));
    }
    if (mode === 'solar') sunPath(R * 1.25);
  }
  function sunPath(R) {
    const pos = [], Y = 2025; for (const [m, d] of [[6, 21], [3, 20], [12, 21]]) { let prev = null; for (let h = 0; h <= 24; h += 0.25) { const p = SOL.position(Date.UTC(Y, m - 1, d) + (h - P.tz) * 36e5, P.lat, P.lon); const v = p.zenith < 90 ? SOL.vector(p).map((x) => x * R) : null; if (v && prev) pos.push(...prev, ...v); prev = v; } }
    for (let a = 0; a < 360; a += 5) pos.push(R * Math.sin(a * rad), R * Math.cos(a * rad), 0, R * Math.sin((a + 5) * rad), R * Math.cos((a + 5) * rad), 0);
    T3.g.aux.add(lines(Float32Array.from(pos), 0xff4f00, 0.75));
  }

  /* ---------------- colour ---------------- */
  const lut = (f) => { const a = new Float32Array(256 * 3); for (let i = 0; i < 256; i++) { const c = d3.rgb(f(i / 255)); a[i * 3] = c.r / 255; a[i * 3 + 1] = c.g / 255; a[i * 3 + 2] = c.b / 255; } a.css = f; return a; };
  const RAMP = { speed: lut(d3.interpolateViridis), solar: lut(d3.interpolateInferno), stress: lut((t) => d3.interpolateYlOrRd(0.05 + 0.95 * t)), diverge: lut(d3.piecewise(d3.interpolateLab, ['#1c3faa', '#6f93ee', '#f1f1ee', '#ff9a68', '#c93400'])), comfort: null };
  const BANDS = ['#2b83ba', '#7fc4a2', '#e8e39a', '#f39c4f', '#c92a1e'];
  const nice = (v) => { if (!(v > 0)) return 1; const e = Math.pow(10, Math.floor(Math.log10(v))), m = v / e; return (m <= 1 ? 1 : m <= 1.5 ? 1.5 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 3 ? 3 : m <= 4 ? 4 : m <= 5 ? 5 : m <= 6 ? 6 : m <= 8 ? 8 : 10) * e; };
  function colored(t, val, lo, hi, ramp, face) { // val per vertex, or per face
    const c = new Float32Array(t.length), f = G.faces(t);
    for (let i = 0; i < f.n; i++) { const sh = 0.86 + 0.14 * Math.abs(f.nn[i * 3] * 0.35 - f.nn[i * 3 + 1] * 0.5 + f.nn[i * 3 + 2] * 0.79); for (let k = 0; k < 3; k++) { const v = val[face ? i : i * 3 + k], j = i * 9 + k * 3; if (!isFinite(v)) { c[j] = c[j + 1] = c[j + 2] = 0.62; continue; } const q = clamp(Math.round((v - lo) / (hi - lo) * 255), 0, 255) * 3; c[j] = ramp[q] * sh; c[j + 1] = ramp[q + 1] * sh; c[j + 2] = ramp[q + 2] * sh; } }
    return new THREE.Mesh(geom(t, c), new THREE.MeshBasicMaterial({ vertexColors: THREE.VertexColors, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  }
  function legend(title, lo, hi, ramp, unit, note) {
    const el = $('#lab-legend'); el.hidden = false;
    if (ramp === 'bands') { el.innerHTML = `<b>${title}</b><div class="lab__bands">${W.COMFORT.map((c, i) => `<span><i style="background:${BANDS[i]}"></i>${c[1]}</span>`).join('')}</div>${note ? `<small>${note}</small>` : ''}`; return; }
    el.innerHTML = `<b>${title}${unit ? ` <i>${unit}</i>` : ''}</b><span class="lab__ramp" style="background:linear-gradient(90deg,${d3.range(0, 1.01, 0.1).map((t) => ramp.css(t)).join(',')})"></span><span class="lab__ticks">${[0, 0.25, 0.5, 0.75, 1].map((t) => `<span>${fmt(+(lo + t * (hi - lo)).toPrecision(3))}</span>`).join('')}</span>${note ? `<small>${note}</small>` : ''}`;
  }

  /* ---------------- drawing ---------------- */
  let hover = [];
  function draw(quick) {
    if (!T3 || !model) return; if (!quick) clear(T3.g.anl); hover = []; const show = (on) => { T3.g.base.visible = on; T3.g.base.traverse((o) => { o.visible = on; }); };
    if (mode !== 'wind') { clear(T3.g.wind); flow = null; } $('#lab-legend').hidden = true; show(true); arrow();
    if (mode === 'wind') drawWind(); if (mode === 'solar' && res.solar) { show(false); drawSolar(); } if (mode === 'structure' && res.structure) { show(false); drawFE(); }
  }
  function drawWind() {
    const w = res.wind, g = T3.g.wind; clear(g); clear(T3.g.anl); if (!w || !w.f) { flow = null; return; }
    const { dom } = w, { nx, ny, nz, h, cells } = dom, UH = P.vb * w.crH, a = -dom.ang, c = Math.cos(a), s = Math.sin(a), [tx, ty] = dom.shift;
    [g, T3.g.anl].forEach((q) => { q.rotation.set(0, 0, a); q.position.set(-tx * c + ty * s, -tx * s - ty * c, 0); });
    let p = null; const top = nice(UH * 1.5), T = W.TERRAIN[w.r ? w.r.terrain : P.terrain], kind = w.live ? 'speed' : V.slice;
    if (V.surf !== 'off' && w.geo) {
      const q = V.surf === 'cp' ? 1 : W.physical(w.r, dom, P.vb, rho()).qH, m = nice(Math.min(1.6, Math.max(Math.abs(w.geo.lo), w.geo.hi)) * q), val = w.geo.cp.map((v) => v * q);
      T3.g.base.traverse((o) => { o.visible = false; }); const mesh = colored(w.geo.t, val, -m, m, RAMP.diverge); T3.g.anl.add(mesh); T3.g.anl.add(lines(w.edge || (w.edge = edges(dom.tris)), 0x2a2a28, 0.35));
      hover.push([mesh, (i) => { const v = (val[i * 3] + val[i * 3 + 1] + val[i * 3 + 2]) / 3; return isFinite(v) ? `<b>${V.surf === 'cp' ? 'Cp ' + v.toFixed(2) : n1(v, 0) + ' Pa'}</b><br>mean surface pressure` : ''; }]); p = [V.surf === 'cp' ? 'Pressure coefficient' : 'Surface pressure', -m, m, RAMP.diverge, V.surf === 'cp' ? '' : 'Pa'];
    }
    const color = (v, sd, z) => { // returns rgb 0–255
      if (kind === 'comfort') { const e = Math.max(v, (v + 3 * sd) / 1.85) * UH; const q = d3.rgb(BANDS[W.COMFORT.findIndex((b) => e <= b[0])]); return [q.r, q.g, q.b]; }
      const t = kind === 'amp' ? (v * UH) / (P.vb * W.cr(z, T)) / 2 : kind === 'turb' ? (sd * UH) / (top * 0.4) : (v * UH) / top, r = kind === 'amp' ? RAMP.diverge : RAMP.speed, j = clamp(Math.round(t * 255), 0, 255) * 3; return [r[j] * 255, r[j + 1] * 255, r[j + 2] * 255]; };
    const tex = (W0, H0, get) => { const cv = document.createElement('canvas'); cv.width = W0; cv.height = H0; const x = cv.getContext('2d'), im = x.createImageData(W0, H0); for (let j = 0; j < H0; j++) for (let i = 0; i < W0; i++) { const q = get(i, j), o = ((H0 - 1 - j) * W0 + i) * 4; if (!q) continue; im.data[o] = q[0]; im.data[o + 1] = q[1]; im.data[o + 2] = q[2]; im.data[o + 3] = 255; } x.putImageData(im, 0, 0); const t = new THREE.Texture(cv); t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
    const mat = (t) => new THREE.MeshBasicMaterial({ map: t, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false, alphaTest: 0.3 });
    if (V.hOn) {
      const z = V.hz, q = plane(w, z), m = new THREE.Mesh(new THREE.PlaneGeometry(nx * h, ny * h), mat(tex(nx, ny, (i, j) => { const v = q.m[i * ny + j]; return isFinite(v) ? color(v, q.sd[i * ny + j], z) : null; })));
      m.position.set(nx * h / 2, ny * h / 2, Math.max(z, h * 0.02)); g.add(m);
      hover.push([m, (i, pt) => { const l = g.worldToLocal(pt.clone()), k = clamp(Math.floor(l.x / h), 0, nx - 1) * ny + clamp(Math.floor(l.y / h), 0, ny - 1), v = q.m[k]; return isFinite(v) ? `<b>${(v * UH).toFixed(1)} m/s</b> at ${n1(z)} m<br>${(v * UH / (P.vb * W.cr(z, T))).toFixed(2)} × undisturbed` + (w.r ? `<br>${W.comfort(Math.max(v, (v + 3 * q.sd[k]) / 1.85) * UH)}` : '') : ''; }]);
    }
    if (V.vOn) {
      const j = clamp(Math.round(dom.base[1] / h), 0, ny - 1), sp = (i, k) => { const id = (i * ny + j) * nz + k; return cells[id] ? NaN : Math.hypot(w.f[0][id], w.f[1][id], w.f[2][id]); }, m = new THREE.Mesh(new THREE.PlaneGeometry(nx * h, nz * h), mat(tex(nx, nz, (i, k) => { const v = sp(i, k); return isFinite(v) ? color(v, w.r ? w.r.sd[(i * ny + j) * nz + k] : 0, (k + 0.5) * h) : null; })));
      m.rotation.x = Math.PI / 2; m.position.set(nx * h / 2, dom.base[1], nz * h / 2); g.add(m);
      hover.push([m, (i, pt) => { const l = g.worldToLocal(pt.clone()), v = sp(clamp(Math.floor(l.x / h), 0, nx - 1), clamp(Math.floor(l.z / h), 0, nz - 1)); return isFinite(v) ? `<b>${(v * UH).toFixed(1)} m/s</b> at ${n1(l.z)} m` : ''; }]);
    }
    if (V.hOn || V.vOn || V.flow) {
      if (kind === 'comfort' && (V.hOn || V.vOn)) legend('Comfort at this wind', 0, 1, 'bands', '', 'Gust-equivalent mean speed'); else if (kind === 'amp' && (V.hOn || V.vOn)) legend('Speed / undisturbed speed', 0, 2, RAMP.diverge); else if (kind === 'turb' && (V.hOn || V.vOn)) legend('Speed fluctuation (σ)', 0, top * 0.4, RAMP.speed, 'm/s'); else legend(w.live ? 'Wind speed, live' : 'Mean wind speed', 0, top, RAMP.speed, 'm/s');
      if (p) { const first = $('#lab-legend').innerHTML; legend(...p); $('#lab-legend').innerHTML = `<div>${$('#lab-legend').innerHTML}</div><div>${first}</div>`; }
    } else if (p) legend(...p);
    startFlow(w, top, UH);
  }

  /* moving streaks through the mean (or live) velocity field */
  let flow = null;
  function startFlow(w, top, UH) {
    if (!V.flow) { flow = null; return; } const N = 700, K = 26, { dom } = w, keep = flow && flow.w === w ? flow : null;
    const f = keep || { w, N, K, x: new Float32Array(N * K * 3), age: new Float32Array(N), v: new Float32Array(N), pos: new Float32Array(N * (K - 1) * 6), col: new Float32Array(N * (K - 1) * 6) };
    f.s = w.f.map((A) => sampler(dom, A)); f.top = top; f.UH = UH; f.dt = Math.max(dom.D, dom.B, dom.H) / 70;
    if (!keep) for (let i = 0; i < N; i++) { seed(f, i); f.age[i] = Math.random() * 160; for (let k = 0; k < Math.random() * 120; k++) step(f, i); }
    f.mesh = lines(f.pos, 0xffffff, 0.95, f.col); f.mesh.frustumCulled = false; T3.g.wind.add(f.mesh); flow = f;
  }
  function seed(f, i) { const d = f.w.dom, r = Math.random(), x = d.base[0] - d.D / 2 - (0.4 + Math.random() * 1.8) * d.L, y = d.base[1] + (Math.random() - 0.5) * (d.B + 2.2 * d.L), z = Math.max(d.h * 0.3, r * r * (d.H * 1.35 + 0.3 * d.L) + 0.02 * d.H); for (let k = 0; k < f.K; k++) { const o = (i * f.K + k) * 3; f.x[o] = x; f.x[o + 1] = y; f.x[o + 2] = z; } f.age[i] = 0; f.v[i] = 0; }
  function step(f, i) {
    const o = i * f.K * 3, X = f.x, u = f.s[0](X[o], X[o + 1], X[o + 2]), v = f.s[1](X[o], X[o + 1], X[o + 2]), w = f.s[2](X[o], X[o + 1], X[o + 2]), d = f.w.dom; f.age[i]++;
    if (!isFinite(u) || f.age[i] > 420 || X[o] > d.base[0] + d.D / 2 + 4 * d.L) return seed(f, i);
    const a = X[o] + u * f.dt / 2, b = X[o + 1] + v * f.dt / 2, c = X[o + 2] + w * f.dt / 2, u2 = f.s[0](a, b, c), v2 = f.s[1](a, b, c), w2 = f.s[2](a, b, c); if (!isFinite(u2)) return seed(f, i);
    X.copyWithin(o + 3, o, o + (f.K - 1) * 3); X[o] += u2 * f.dt; X[o + 1] += v2 * f.dt; X[o + 2] = Math.max(0.02, X[o + 2] + w2 * f.dt); f.v[i] = Math.hypot(u2, v2, w2);
  }
  function flowStep() {
    if (!flow || mode !== 'wind') return; const f = flow, R = RAMP.speed, dark = DE.isDark(), bg = dark ? 0.1 : 0.93; let q = 0;
    for (let i = 0; i < f.N; i++) { step(f, i); const j = clamp(Math.round(f.v[i] * f.UH / f.top * 255), 0, 255) * 3;
      for (let k = 0; k < f.K - 1; k++) { const o = (i * f.K + k) * 3, t = k / (f.K - 1); for (let e = 0; e < 2; e++) for (let a = 0; a < 3; a++) { f.pos[q] = f.x[o + e * 3 + a]; f.col[q++] = R[j + a] * (1 - t) + bg * t; } } }
    f.mesh.geometry.attributes.position.needsUpdate = true; f.mesh.geometry.attributes.color.needsUpdate = true;
  }

  function drawSolar() {
    const s = res.solar, k = V.sol, val = k === 'Wh' ? s.r.Wh.map((v) => v / 1000) : k === 'hrs' ? s.r.hrs.map((v) => v / s.per.days) : s.r.svf.map((v) => v * 100); let m = 0; for (const v of val) m = Math.max(m, v); const hi = k === 'svf' ? 100 : nice(m);
    clear(T3.g.anl); T3.g.anl.rotation.set(0, 0, 0); T3.g.anl.position.set(0, 0, 0); const mesh = colored(s.tris, val, 0, hi, RAMP.solar, true); T3.g.anl.add(mesh); T3.g.anl.add(lines(edges(tris()), 0x111111, 0.35));
    const lab = { Wh: ['Radiation', 'kWh/m²'], hrs: ['Direct sun', 'h/day'], svf: ['Sky view', '%'] }[k]; legend(lab[0], 0, hi, RAMP.solar, lab[1]); hover.push([mesh, (i) => `<b>${fmt(+val[i].toPrecision(3))} ${lab[1]}</b>`]);
  }
  function drawFE() {
    const { v, r, util, u } = res.structure, { nx, ny, nz, d, org } = v, t = [], val = [], ids = [], SY = nz + 1, SX = (ny + 1) * SY, amp = defoScale(), idx = new Int32Array(nx * ny * nz).fill(-1); r.el.forEach((c, j) => { idx[c] = j; });
    const F = [[[1, 0, 0], [1, 3, 7, 5]], [[-1, 0, 0], [0, 4, 6, 2]], [[0, 1, 0], [2, 6, 7, 3]], [[0, -1, 0], [0, 1, 5, 4]], [[0, 0, 1], [4, 5, 7, 6]], [[0, 0, -1], [0, 2, 3, 1]]];
    r.el.forEach((c, j) => { const z = c % nz, y = ((c / nz) | 0) % ny, x = (c / (ny * nz)) | 0; F.forEach(([n, q]) => { const a = x + n[0], b = y + n[1], e = z + n[2]; if (a >= 0 && b >= 0 && e >= 0 && a < nx && b < ny && e < nz && idx[(a * ny + b) * nz + e] >= 0) return;
      const P4 = q.map((k) => { const X = x + (k & 1), Y = y + ((k >> 1) & 1), Z = z + (k >> 2), i = (X * SX + Y * SY + Z) * 3; return [org[0] + X * d[0] + r.U[i] * amp, org[1] + Y * d[1] + r.U[i + 1] * amp, org[2] + Z * d[2] + r.U[i + 2] * amp, Math.hypot(r.U[i], r.U[i + 1], r.U[i + 2]) * 1000]; });
      [0, 1, 2, 0, 2, 3].forEach((k) => { t.push(P4[k][0], P4[k][1], P4[k][2]); val.push(V.fe === 'u' ? P4[k][3] : V.fe === 'vm' ? r.vm[j] / 1e6 : util[j] * 100); }); ids.push(j, j); }); });
    const hi = V.fe === 'u' ? nice(u * 1000) : V.fe === 'vm' ? nice(res.structure.vm99 / 1e6) : Math.max(nice(Math.max(...res.structure.parts.map((p) => p.util)) * 100), 1), ramp = V.fe === 'u' ? RAMP.speed : RAMP.stress, un = V.fe === 'u' ? 'mm' : V.fe === 'vm' ? 'MPa' : '%';
    clear(T3.g.anl); T3.g.anl.rotation.set(0, 0, 0); T3.g.anl.position.set(0, 0, 0); const mesh = colored(Float32Array.from(t), val, 0, hi, ramp); T3.g.anl.add(mesh);
    T3.g.anl.add(lines(edges(G.merge(model.parts.filter((p) => p.mat !== 'none'))), DE.isDark() ? 0xededea : 0x111111, 0.22));
    legend({ u: 'Displacement', vm: 'Von Mises stress', util: 'Strength used' }[V.fe], 0, hi, ramp, un, `Shape exaggerated ${n1(amp, 0)} ×`); hover.push([mesh, (i) => { const j = ids[i]; return `<b>${fmt(+((val[i * 3] + val[i * 3 + 1] + val[i * 3 + 2]) / 3).toPrecision(3))} ${un}</b><br>${esc(v.parts[v.mat[r.el[j]]].name)}`; }]);
  }
  const defoScale = () => { const s = res.structure; return s && s.u > 0 ? V.defo * 0.06 * Math.max(...model.size) / s.u : 0; };

  function probe(e) {
    const tip = $('#tooltip'); if (!hover.length) { tip.hidden = true; return; } const b = T3.renderer.domElement.getBoundingClientRect(), rc = new THREE.Raycaster(); rc.setFromCamera ? rc.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), T3.camera) : 0;
    let best = null; hover.forEach(([m, f]) => { const h = rc.intersectObject(m)[0]; if (h && (!best || h.distance < best.h.distance)) { const i = h.indices ? h.indices[0] : h.face ? h.face.a : 0, s = f(Math.floor(i / 3), h.point); if (s) best = { h, s }; } });
    tip.hidden = !best; if (best) { tip.innerHTML = best.s; tip.style.left = Math.min(e.clientX + 14, innerWidth - 220) + 'px'; tip.style.top = e.clientY + 14 + 'px'; }
  }

  /* ======================================================================
     Layer bar + results
     ====================================================================== */
  const viewLabel = (k) => (k === 'hz' ? n1(V.hz) + ' m' : n1(defoScale(), 0) + ' ×');
  function layers() {
    const el = $('#lab-layers'), seg = (k, o) => `<div class="seg seg--sm">${o.map(([v, l]) => `<button class="seg__btn${V[k] === v ? ' is-on' : ''}" data-v="${k}:${v}" aria-pressed="${V[k] === v}">${l}</button>`).join('')}</div>`, tog = (k, l) => `<button class="btn btn--sm lab__tog${V[k] ? ' is-on' : ''}" data-v="${k}:toggle" aria-pressed="${!!V[k]}">${l}</button>`;
    if (mode === 'wind') { const w = res.wind; el.innerHTML = !w || !w.f ? '' : (w.r ? seg('surf', [['p', 'Pressure'], ['cp', 'Cp'], ['off', 'Plain']]) + seg('slice', [['speed', 'Speed'], ['amp', 'Speed-up'], ['turb', 'Gustiness'], ['comfort', 'Comfort']]) : '') + `<div class="lab__togs">${tog('flow', 'Flow')}${tog('vOn', 'Section')}${tog('hOn', 'Plan')}${V.hOn ? `<label class="lab__rng">at <b id="lab-hz">${viewLabel('hz')}</b><input type="range" data-view="hz" min="0.5" max="${Math.max(2, Math.ceil(w.dom.H * 1.3))}" step="0.5" value="${V.hz}" aria-label="Height of the plan slice"></label>` : ''}</div>`; }
    if (mode === 'solar') el.innerHTML = res.solar ? seg('sol', [['Wh', 'Radiation'], ['hrs', 'Sun hours'], ['svf', 'Sky view']]) : '';
    if (mode === 'structure') el.innerHTML = res.structure ? seg('fe', [['u', 'Displacement'], ['vm', 'Stress'], ['util', 'Strength used']]) + `<label class="lab__rng">Exaggerate <b id="lab-defo">${viewLabel('defo')}</b><input type="range" data-view="defo" min="0" max="3" step="0.05" value="${V.defo}" aria-label="Deformation scale"></label>` : '';
  }

  const kpi = (l, v, u, big) => `<div class="lab__kpi${big ? ' lab__kpi--big' : ''}"><dt>${l}</dt><dd>${v}<i>${u}</i></dd></div>`;
  const block = (t, h) => `<section class="side-block"><p class="eyebrow">${t}</p>${h}</section>`;
  const force = (N) => { const a = Math.abs(N); return a >= 1e6 ? [n1(N / 1e6, 2), 'MN'] : a >= 1e3 ? [n1(N / 1e3, a > 1e5 ? 0 : 1), 'kN'] : [n1(N, 0), 'N']; };
  const bars = (rows, max, unit) => `<div class="lab__bars">${rows.map(([l, v, t]) => `<div><span>${esc(l)}</span><i><b style="width:${clamp((v / max) * 100, 0, 100)}%"></b></i><em>${t ?? fmt(+v.toPrecision(3))}${unit}</em></div>`).join('')}</div>`;
  const flag = (ok, t) => `<li class="${ok ? 'ok' : 'no'}">${t}</li>`;

  function output() {
    const el = $('#lab-out'); if (!el) return; let h = '';
    const how = { wind: 'Large-eddy simulation of the wind around your model. The flow appears live while it runs, then forces, pressures and street-level comfort are averaged.', solar: 'Sun and sky radiation on every surface, with shading by the model itself.', structure: 'Finite-element analysis of displacement and stress under self-weight, live, wind or seismic load.' }[mode];
    const w = res.wind;
    if (mode === 'wind' && w && !w.live) {
      const p = W.physical(w.r, w.dom, P.vb, rho()), q = ped(w), Fx = force(p.Fx), pk = force(p.Fx * p.gust), Fy = force(p.Fy), M = force(p.Mx);
      h = block('Wind load on the model', `<dl class="lab__kpis">${kpi('Mean drag', ...Fx, 1)}${kpi('Peak gust drag', ...pk, 1)}${kpi('Drag coefficient', w.r.Cf[0].toFixed(2), '')}${kpi('Crosswind', ...Fy)}${kpi('Overturning', M[0], M[1] + '·m')}${kpi('Highest pressure', n1(w.geo.hi * p.qH, 0), 'Pa')}${kpi('Strongest suction', n1(w.geo.lo * p.qH, 0), 'Pa')}${kpi('Wind at roof', p.UH.toFixed(1), 'm/s')}</dl>`) +
        block('Load by height', heights(w, p)) +
        block('Street level, 1.5 m', `<dl class="lab__kpis">${kpi('Fastest', q.max.toFixed(1), 'm/s')}${kpi('Speed-up', q.amp.toFixed(2), '×')}</dl>` + bars(W.COMFORT.map((c, i) => [c[1], q.band[i] * 100, n1(q.band[i] * 100, 0)]), 100, ' %') + '<p class="hint">Share of the area around the model, for this one wind. A comfort rating needs hourly wind data for the whole year.</p>') +
        block('Drag over time', spark(w.r)) +
        block('Reliability', `<ul class="lab__flags">${flag(w.dom.cross >= 10, `${w.dom.cross} cells across the model${w.dom.cross < 10 ? '. Use a finer mesh' : ''}`)}${flag(w.dom.blockage < 0.05, `Blockage ${(w.dom.blockage * 100).toFixed(1)} %${w.dom.blockage >= 0.05 ? '. Loads read slightly high; use the large domain' : ''}`)}${flag(w.r.drift < 0.05, `Mean drag drifts ${(w.r.drift * 100).toFixed(1)} %${w.r.drift >= 0.05 ? '. Average for longer' : ''}`)}${flag(w.dom.h < 3, `Cell size ${w.dom.h.toFixed(2)} m${w.dom.h >= 3 ? '. Street-level values are approximate' : ''}`)}</ul>`);
    } else if (mode === 'solar' && res.solar) {
      const s = solStats(), m = Math.max(...s.or.map((o) => o[1]));
      h = block('Solar radiation on the model', `<dl class="lab__kpis">${kpi('Average', fmt(+s.avg.toPrecision(3)), 'kWh/m²', 1)}${kpi('Total', fmt(+(s.total / 1000).toPrecision(3)), 'MWh', 1)}${kpi('Highest', fmt(+s.max.toPrecision(3)), 'kWh/m²')}${kpi('Direct sun, average', (s.hrs / s.days).toFixed(1), 'h/day')}</dl>`) + block('By orientation', bars(s.or, m, ' kWh/m²')) +
        block('Sky', `<dl class="lab__kpis">${kpi('Open horizontal', fmt(+(res.solar.per.ghi / 1000).toPrecision(4)), 'kWh/m²')}${kpi('Of it diffuse', n1(res.solar.per.dhi / res.solar.per.ghi * 100, 0), '%')}${kpi('Peak', n1(res.solar.per.peak, 0), 'W/m²')}${kpi('Sunshine', n1(res.solar.per.sunHours / s.days, 1), 'h/day')}</dl><p class="hint">Source: ${esc(res.solar.label)}</p>`);
    } else if (mode === 'structure' && res.structure) {
      const s = res.structure, H = model.size[2], util = Math.max(...s.parts.map((p) => p.util)), G0 = force(s.tot.self * s.gG), R = s.r.R, Wn = Math.hypot(...s.tot.wind), sup = Math.hypot(R[0], R[1]), W2 = force(Wn || s.tot.seismic);
      h = block('Response', `<dl class="lab__kpis">${kpi('Largest displacement', fmt(+(s.u * 1000).toPrecision(3)), 'mm', 1)}${kpi('Strength used', n1(util * 100, util < 0.1 ? 1 : 0), '%', 1)}${kpi('Sway at top', fmt(+(s.top * 1000).toPrecision(3)), 'mm')}${kpi('Downward', fmt(+(s.down * 1000).toPrecision(3)), 'mm')}${kpi('Stress, 99 % below', fmt(+(s.vm99 / 1e6).toPrecision(3)), 'MPa')}${kpi('Peak stress', fmt(+(s.vmMax / 1e6).toPrecision(3)), 'MPa')}</dl>`) +
        block('Strength used by part', bars(s.parts.map((p) => [`${p.name}`, p.util * 100, n1(p.util * 100, p.util < 0.1 ? 1 : 0)]), Math.max(100, util * 100), ' %')) +
        block('Loads and supports', `<dl class="lab__kpis">${kpi('Self-weight', ...G0)}${kpi('Live load', ...force(s.tot.live))}${kpi(s.tot.seismic ? 'Seismic' : 'Wind', ...W2)}${kpi('Vertical reaction', ...force(R[2]))}${kpi('Horizontal reaction', ...force(sup))}</dl>`) +
        block('Reliability', `<ul class="lab__flags">${flag(s.top < H / 500, `Sway is ${s.top > 1e-9 ? 'H/' + n1(H / s.top, 0) : 'zero'}; H/500 is a common limit`)}${flag(util < 1, util < 1 ? 'Stress stays below design strength' : 'Stress exceeds design strength')}${flag(s.v.thin < 0.3, s.v.thin < 0.3 ? 'Mesh resolves most members' : `${n1(s.v.thin * 100, 0)} % of the mesh is over five times thicker than the real member. Local stresses are approximate; use a finer mesh`)}${flag(!s.v.lost, s.v.lost ? `${n1(s.v.lost / (s.v.lost + s.v.n) * 100, 0)} % of the material does not touch the supported structure and was left out` : 'All parts connect to the ground')}</ul><p class="hint">Linear elastic, for early design. It does not check buckling, connections or reinforcement. An engineer must verify the structure.</p>`);
    }
    const table = runs.length ? block('Runs', `<div class="lab__runs">${runs.slice(0, 12).map((r) => `<div><b>${esc(r.model)}</b><span>${esc(r.setup)}</span><em>${[r.a, r.b, r.c].map(([l, v, u]) => `${l} ${fmt(+(+v).toPrecision(3))}${u ? ' ' + u : ''}`).join(' · ')}</em></div>`).join('')}</div><button class="btn btn--sm" id="lab-csv">Export runs as CSV</button>`) : '';
    el.innerHTML = (h || block('Results', `<p class="lab__how">${how}</p><p class="hint">Set the conditions on the left and press Run. Everything is computed on this computer.</p>`)) + table;
  }
  function heights(w, p) {
    const k = p.qH * p.A, H = w.dom.H, n = 10, a = new Array(n).fill(0); // each mesh layer is shared between the bands it overlaps
    w.r.layers.forEach(([z, x]) => { const lo = z - w.dom.h / 2, hi = Math.min(H, z + w.dom.h / 2); if (hi <= lo) { a[n - 1] += x * k; return; } for (let i = 0; i < n; i++) { const o = Math.min(hi, (i + 1) * H / n) - Math.max(lo, i * H / n); if (o > 0) a[i] += x * k * o / (hi - lo); } });
    const m = Math.max(...a.map(Math.abs)) || 1; return bars(a.map((v, i) => [`${n1((i / n) * H, H < 20 ? 1 : 0)}–${n1(((i + 1) / n) * H, H < 20 ? 1 : 0)} m`, v, n1(v / 1000, m > 1e4 ? 0 : 2)]).reverse(), m, ' kN');
  }
  function spark(r) {
    const X = 260, Y = 64, s = r.series.filter((q) => q[0] > r.steps * 0.08), v = s.map((q) => q[1]).sort((a, b) => a - b), lo = v[Math.floor(v.length * 0.02)], hi = v[Math.floor(v.length * 0.98)], x = (t) => (t / r.steps) * X, y = (q) => clamp(Y - 4 - ((q - lo) / (hi - lo || 1)) * (Y - 8), 0, Y);
    return `<svg class="lab__spark" viewBox="0 0 ${X} ${Y}" role="img" aria-label="Drag coefficient over time"><rect x="${x(r.spin)}" y="0" width="${X - x(r.spin)}" height="${Y}"/><path d="M${s.map((q) => x(q[0]).toFixed(1) + ' ' + y(q[1]).toFixed(1)).join('L')}"/><line x1="${x(r.spin)}" x2="${X}" y1="${y(r.Cf[0])}" y2="${y(r.Cf[0])}"/></svg><p class="hint">Drag coefficient. The shaded part is averaged; its mean is ${r.Cf[0].toFixed(2)}.</p>`;
  }
  L.state = () => ({ mode, P, V, res, model, runs, job: !!job });
})(window.DE);
