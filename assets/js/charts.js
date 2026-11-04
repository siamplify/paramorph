/* ==========================================================================
   Paramorph — charts: parallel coordinates (canvas + SVG) and scatter
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const { $, fmt, designLabel, esc } = DE.util;
  const charts = DE.charts = {};
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  /* ========================= Tooltip ========================= */
  const tip = {
    show(html, x, y) {
      const el = $('#tooltip');
      el.innerHTML = html; el.hidden = false;
      const w = el.offsetWidth, h = el.offsetHeight;
      let left = x + 14, top = y + 14;
      if (left + w > innerWidth - 8) left = x - w - 14;
      if (top + h > innerHeight - 8) top = y - h - 14;
      el.style.left = Math.max(8, left) + 'px'; el.style.top = Math.max(8, top) + 'px';
    },
    hide() { $('#tooltip').hidden = true; }
  };
  charts.tip = tip;

  charts.rowTip = function (r) {
    const S = DE.state;
    const keys = [S.colorBy, ...DE.visibleDims().filter((d) => d.kind === 'out').map((d) => d.key)]
      .filter((k, i, a) => k && a.indexOf(k) === i).slice(0, 5);
    const lines = keys.map((k) => `${esc(k)}: <b>${esc(fmt(r.values[k]))}</b>`).join('<br>');
    const ai = S.ai.scores[r.id] != null ? `<br>AI score: <b>${S.ai.scores[r.id]}</b>` : '';
    return `<b>${designLabel(r.id)}</b>${r.title ? ' · ' + esc(r.title) : ''}<br>${lines}${ai}`;
  };

  /* ========================= Parallel coordinates ========================= */
  const pc = { y: {}, x: null, W: 0, H: 0, m: { t: 56, r: 40, b: 14, l: 40 }, silent: false };

  function yScale(d, H) {
    const range = [H - pc.m.b, pc.m.t];
    if (d.numeric) return d3.scaleLinear().domain(DE.scaleDomain(d)).range(range);
    return d3.scalePoint().domain(d.uniques).range(range).padding(0.3);
  }

  function rowY(r, d) {
    const v = r.values[d.key];
    if (d.numeric && (v == null || isNaN(v))) return null;
    const y = pc.y[d.key](v);
    return y == null || isNaN(y) ? null : y;
  }

  charts.renderPC = function () {
    const host = $('#pc');
    if (!host || !DE.state.rows.length) return;
    const dims = DE.visibleDims();
    const scrollW = $('#pc-scroll').clientWidth;
    const minPer = innerWidth < 720 ? 78 : 84;
    const W = Math.max(scrollW, dims.length * minPer + pc.m.l + pc.m.r);
    const H = host.clientHeight;
    host.style.width = W + 'px';
    pc.W = W; pc.H = H; pc.dims = dims;
    pc.x = d3.scalePoint().domain(dims.map((d) => d.key)).range([pc.m.l, W - pc.m.r]);
    pc.y = {};
    dims.forEach((d) => { pc.y[d.key] = yScale(d, H); });

    // canvases
    const dpr = window.devicePixelRatio || 1;
    ['pc-lines', 'pc-hl'].forEach((id) => {
      let c = host.querySelector('#' + id);
      if (!c) { c = document.createElement('canvas'); c.id = id; host.appendChild(c); }
      c.width = W * dpr; c.height = H * dpr; c.style.width = W + 'px'; c.style.height = H + 'px';
      c.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
    });

    // svg
    let svg = d3.select(host).select('svg');
    if (svg.empty()) {
      svg = d3.select(host).append('svg');
      svg.append('rect').attr('class', 'hit').attr('fill', 'transparent');
      svg.append('g').attr('class', 'dims');
      svg.on('mousemove', onPCMove).on('mouseleave', () => { if (DE.state.hover != null) DE.setHover(null); tip.hide(); })
        .on('click', onPCClick);
    }
    svg.attr('width', W).attr('height', H);
    svg.select('rect.hit').attr('width', W).attr('height', H);

    const S = DE.state;
    const spacing = dims.length > 1 ? pc.x.step() : W;
    const g = svg.select('g.dims').selectAll('g.dim').data(dims, (d) => d.key);
    g.exit().remove();
    const gEnter = g.enter().append('g').attr('class', 'dim');
    gEnter.append('g').attr('class', 'axis');
    gEnter.append('g').attr('class', 'target-mark');
    gEnter.append('g').attr('class', 'brush');
    const tEnter = gEnter.append('g').attr('class', 'axis-title');
    tEnter.append('rect');
    tEnter.append('text').attr('class', 'axis-kind');
    tEnter.append('text').attr('class', 'axis-name');

    const all = gEnter.merge(g);
    all.attr('transform', (d) => `translate(${pc.x(d.key)},0)`);

    all.each(function (d) {
      const sel = d3.select(this);
      const y = pc.y[d.key];
      const ticksN = +S.settings.dimTicks[d.key] || Math.max(3, Math.min(8, Math.round(H / 60)));
      const ax = d3.axisLeft(y).tickSizeOuter(0).tickSize(4);
      if (d.numeric) {
        ax.ticks(ticksN, '~s');
        if (d.kind === 'rating') ax.tickValues([0, 1, 2, 3, 4, 5]).tickFormat(d3.format('d'));
        else if (d.uniques.length <= 12) ax.tickValues(d.uniques.filter((v) => v >= y.domain()[0] && v <= y.domain()[1])).tickFormat((v) => fmt(v));
        else ax.tickFormat((v) => fmt(v));
      } else {
        ax.tickFormat((v) => String(v).length > 10 ? String(v).slice(0, 9) + '…' : v);
      }
      sel.select('.axis').call(ax);

      // title (wrap to two lines)
      const t = sel.select('.axis-title').classed('is-color', S.colorBy === d.key);
      t.select('.axis-kind').attr('text-anchor', 'middle').attr('y', 12)
        .attr('class', 'axis-kind' + (d.kind === 'out' ? ' is-out' : ''))
        .text((pc.dims.indexOf(d) + 1 < 10 ? '0' : '') + (pc.dims.indexOf(d) + 1) + ' / ' + (d.kind === 'in' ? 'in' : d.kind === 'out' ? 'out' : d.kind === 'rating' ? 'rate' : 'other'));
      const name = t.select('.axis-name').attr('text-anchor', 'middle');
      wrap(name, d.label, Math.max(60, spacing - 10));
      t.select('rect').attr('x', -spacing / 2 + 4).attr('width', Math.max(10, spacing - 8)).attr('y', 0).attr('height', pc.m.t - 10);
      t.select('title').remove();
      t.append('title').text(d.label + ' — click to color by, drag to reorder');

      // target mark
      const mark = S.settings.dimMark[d.key];
      const tm = sel.select('.target-mark');
      tm.selectAll('*').remove();
      if (mark && mark.value !== '' && mark.value != null && d.numeric) {
        const ty = y(+mark.value);
        if (isFinite(ty)) {
          tm.append('line').attr('x1', -9).attr('x2', 9).attr('y1', ty).attr('y2', ty);
          tm.append('text').attr('x', 11).attr('y', ty + 3.5).text((mark.prefix ? mark.prefix + ' ' : '') + fmt(+mark.value));
        }
      }

      // brush
      const brush = d3.brushY().extent([[-11, pc.m.t - 2], [11, H - pc.m.b + 2]])
        .on('brush end', (ev) => onBrush(ev, d));
      const bg = sel.select('.brush').call(brush);
      pc.silent = true;
      const b = S.brushes[d.key];
      if (b) {
        if (d.numeric) bg.call(brush.move, [y(b[1]), y(b[0])].sort((a, c) => a - c));
        else { const ys = b.map((v) => y(v)).filter((v) => v != null); if (ys.length) bg.call(brush.move, [Math.min(...ys) - 4, Math.max(...ys) + 4]); }
      } else bg.call(brush.move, null);
      pc.silent = false;
    });

    // drag to reorder, click to colour
    all.select('.axis-title').call(d3.drag()
      .container(svg.node())
      .on('start', function (ev, d) { d.__x0 = ev.x; d.__moved = false; d3.select(this.parentNode).raise(); })
      .on('drag', function (ev, d) {
        if (Math.abs(ev.x - d.__x0) > 4) d.__moved = true;
        if (!d.__moved) return;
        d3.select(this).classed('is-dragging', true);
        const x = Math.max(pc.m.l, Math.min(pc.W - pc.m.r, ev.x));
        d3.select(this.parentNode).attr('transform', `translate(${x},0)`);
        d.__drag = x;
      })
      .on('end', function (ev, d) {
        d3.select(this).classed('is-dragging', false);
        if (!d.__moved) { DE.setColorBy(d.key); return; }
        const pos = (k) => (k === d.key ? d.__drag : pc.x(k));
        const vis = pc.dims.map((x) => x.key).sort((a, b) => pos(a) - pos(b));
        const hiddenKeys = S.order.filter((k) => S.hidden.has(k));
        S.order = vis.concat(hiddenKeys);
        delete d.__drag;
        DE.emit('order');
      }));

    charts.drawLines();
    charts.drawHighlight();
  };

  function wrap(textSel, label, width) {
    textSel.selectAll('tspan').remove();
    const words = String(label).split(/\s+/);
    const lines = [];
    let line = '';
    const ctx = wrap.ctx || (wrap.ctx = document.createElement('canvas').getContext('2d'));
    ctx.font = '500 12px Geist, Helvetica, Arial, sans-serif';
    words.forEach((w) => {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > width && line) { lines.push(line); line = w; }
      else line = test;
    });
    if (line) lines.push(line);
    const shown = lines.slice(0, 2);
    if (lines.length > 2) shown[1] = shown[1].replace(/.{0,2}$/, '') + '…';
    shown.forEach((l, i) => {
      let s = l;
      while (ctx.measureText(s).width > width && s.length > 3) s = s.slice(0, -2) + '…';
      textSel.append('tspan').attr('x', 0).attr('y', 28 + i * 14).text(s);
    });
  }

  function onBrush(ev, d) {
    if (pc.silent || !ev.sourceEvent) return;
    const S = DE.state;
    if (!ev.selection) { delete S.brushes[d.key]; }
    else {
      const [y0, y1] = ev.selection, y = pc.y[d.key];
      if (d.numeric) S.brushes[d.key] = [y.invert(y1), y.invert(y0)];
      else S.brushes[d.key] = d.uniques.filter((v) => { const yy = y(v); return yy >= y0 && yy <= y1; });
    }
    DE.refilter();
  }

  charts.drawLines = function () {
    const c = $('#pc-lines'); if (!c) return;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, pc.W, pc.H);
    const S = DE.state, dims = pc.dims;
    if (!dims || !dims.length) return;
    const passing = new Set(S.filtered.map((r) => r.id));
    const base = DE.baseRows();

    // context lines
    ctx.lineWidth = 1;
    ctx.strokeStyle = css('--line-ctx');
    ctx.beginPath();
    base.forEach((r) => { if (!passing.has(r.id)) path(ctx, r, dims); });
    ctx.stroke();

    // foreground lines
    const color = DE.colorScale();
    const n = S.filtered.length;
    ctx.globalAlpha = Math.max(0.18, Math.min(0.85, 26 / Math.sqrt(n + 1)));
    ctx.lineWidth = n < 60 ? 1.8 : 1.2;
    // batch by colour for speed
    const groups = new Map();
    S.filtered.forEach((r) => { const k = color(r); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
    groups.forEach((rows, col) => {
      ctx.strokeStyle = col; ctx.beginPath();
      rows.forEach((r) => path(ctx, r, dims));
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  };

  function path(ctx, r, dims) {
    let pen = false;
    for (let i = 0; i < dims.length; i++) {
      const d = dims[i], y = rowY(r, d), x = pc.x(d.key);
      if (y == null) { pen = false; continue; }
      if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
    }
  }

  charts.drawHighlight = function () {
    const c = $('#pc-hl'); if (!c) return;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, pc.W, pc.H);
    const S = DE.state;
    const draw = (id, col, w) => {
      const r = S.byId && S.byId.get(id); if (!r || !pc.dims) return;
      ctx.strokeStyle = css('--surface'); ctx.lineWidth = w + 3; ctx.beginPath(); path(ctx, r, pc.dims); ctx.stroke();
      ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); path(ctx, r, pc.dims); ctx.stroke();
      pc.dims.forEach((d) => { const y = rowY(r, d); if (y != null) { ctx.fillStyle = col; ctx.fillRect(pc.x(d.key) - 3, y - 3, 6, 6); } });
    };
    if (S.selected != null) draw(S.selected, css('--text'), 3);
    if (S.hover != null && S.hover !== S.selected) draw(S.hover, css('--text-2'), 2);
  };

  function nearestLine(mx, my) {
    const dims = pc.dims; if (!dims || dims.length < 2) return null;
    let i = 0;
    while (i < dims.length - 2 && pc.x(dims[i + 1].key) < mx) i++;
    const a = dims[i], b = dims[i + 1];
    const xa = pc.x(a.key), xb = pc.x(b.key);
    if (mx < xa - 12 || mx > xb + 12) return null;
    const t = Math.max(0, Math.min(1, (mx - xa) / (xb - xa)));
    let best = null, bd = 6;
    DE.state.filtered.forEach((r) => {
      const ya = rowY(r, a), yb = rowY(r, b);
      if (ya == null || yb == null) return;
      const dd = Math.abs(ya + (yb - ya) * t - my);
      if (dd < bd) { bd = dd; best = r; }
    });
    return best;
  }

  function onPCMove(ev) {
    if (ev.target.closest && ev.target.closest('.brush, .axis-title')) return;
    const [mx, my] = d3.pointer(ev);
    const r = nearestLine(mx, my);
    if (r) { DE.setHover(r.id); tip.show(charts.rowTip(r), ev.clientX, ev.clientY); }
    else { if (DE.state.hover != null) DE.setHover(null); tip.hide(); }
  }
  function onPCClick(ev) {
    if (ev.target.closest && ev.target.closest('.brush, .axis-title')) return;
    const [mx, my] = d3.pointer(ev);
    const r = nearestLine(mx, my);
    if (r) DE.select(r.id);
  }

  charts.pcPNG = function () {
    const host = $('#pc'); if (!host) return null;
    const W = pc.W, H = pc.H, dpr = 2;
    const out = document.createElement('canvas');
    out.width = W * dpr; out.height = H * dpr;
    const ctx = out.getContext('2d');
    ctx.fillStyle = css('--surface'); ctx.fillRect(0, 0, out.width, out.height);
    ['#pc-lines', '#pc-hl'].forEach((s) => ctx.drawImage($(s), 0, 0, out.width, out.height));
    const svg = host.querySelector('svg').cloneNode(true);
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const fg = css('--text'), acc = css('--accent');
    svg.querySelectorAll('path, line').forEach((n) => n.setAttribute('stroke', n.closest('.target-mark') ? acc : fg));
    svg.querySelectorAll('text').forEach((n) => { n.setAttribute('fill', n.closest('.target-mark') ? acc : fg); n.setAttribute('font-family', 'Helvetica, Arial, sans-serif'); n.setAttribute('font-size', n.classList.contains('axis-kind') ? '8' : n.closest('.axis-title') ? '11' : '10'); if (n.closest('.axis-title')) n.setAttribute('font-weight', '700'); });
    svg.querySelectorAll('.brush .selection').forEach((n) => { n.setAttribute('fill', acc); n.setAttribute('fill-opacity', '.14'); n.setAttribute('stroke', acc); });
    svg.querySelectorAll('.brush .overlay, .brush .handle, rect.hit, .axis-title rect').forEach((n) => n.setAttribute('fill', 'none'));
    const xml = new XMLSerializer().serializeToString(svg);
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { ctx.drawImage(img, 0, 0, out.width, out.height); out.toBlob(resolve, 'image/png'); };
      img.onerror = () => out.toBlob(resolve, 'image/png');
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
    });
  };

  /* ========================= Scatter ========================= */
  const sc = { m: { t: 10, r: 14, b: 40, l: 52 } };

  charts.renderScatter = function () {
    const host = $('#sc'); if (!host) return;
    const S = DE.state;
    const xd = DE.dim($('#sc-x').value), yd = DE.dim($('#sc-y').value);
    host.innerHTML = '';
    if (!xd || !yd) { host.innerHTML = '<p class="hint" style="padding:20px">Not enough numeric columns for a scatter plot.</p>'; return; }
    const W = host.clientWidth, H = host.clientHeight, m = sc.m;
    const base = DE.baseRows().filter((r) => isFinite(r.values[xd.key]) && isFinite(r.values[yd.key]));
    const x = d3.scaleLinear().domain(DE.scaleDomain(xd)).nice().range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain(DE.scaleDomain(yd)).nice().range([H - m.b, m.t]);
    sc.x = x; sc.y = y; sc.xd = xd; sc.yd = yd;

    const svg = d3.select(host).append('svg').attr('viewBox', `0 0 ${W} ${H}`);
    svg.append('g').attr('class', 'grid').attr('transform', `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(5).tickSize(-(H - m.t - m.b)).tickFormat('')).call((g) => g.select('.domain').remove());
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`)
      .call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat('')).call((g) => g.select('.domain').remove());
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(5, '~s').tickSizeOuter(0));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5, '~s').tickSizeOuter(0));
    svg.append('text').attr('class', 'axis-label').attr('x', W - m.r).attr('y', H - 6).attr('text-anchor', 'end').text(xd.label);
    svg.append('text').attr('class', 'axis-label').attr('x', -m.t).attr('y', 12).attr('transform', 'rotate(-90)').attr('text-anchor', 'end').text(yd.label);

    const passing = new Set(S.filtered.map((r) => r.id));
    const color = DE.colorScale();
    const ctxRows = base.filter((r) => !passing.has(r.id));
    const fgRows = base.filter((r) => passing.has(r.id));
    svg.append('g').selectAll('circle').data(ctxRows).join('circle')
      .attr('cx', (r) => x(r.values[xd.key])).attr('cy', (r) => y(r.values[yd.key])).attr('r', 2)
      .attr('fill', css('--line-ctx'));
    svg.append('g').selectAll('circle').data(fgRows).join('circle').attr('class', 'dot')
      .attr('cx', (r) => x(r.values[xd.key])).attr('cy', (r) => y(r.values[yd.key])).attr('r', fgRows.length > 400 ? 2.4 : 3.2)
      .attr('fill', (r) => color(r)).attr('fill-opacity', 0.85);

    if ($('#sc-pareto').checked && fgRows.length) {
      const dx = (S.objectives[xd.key] && S.objectives[xd.key].dir) || 'min';
      const dy = (S.objectives[yd.key] && S.objectives[yd.key].dir) || 'min';
      const front = DE.analysis.pareto(fgRows, [{ key: xd.key, dir: dx }, { key: yd.key, dir: dy }])
        .sort((a, b) => a.values[xd.key] - b.values[xd.key]);
      svg.append('path').attr('class', 'pareto').attr('d', d3.line().curve(dx === dy ? d3.curveStepAfter : d3.curveStepBefore)
        .x((r) => x(r.values[xd.key])).y((r) => y(r.values[yd.key]))(front));
      svg.append('g').selectAll('rect').data(front).join('rect')
        .attr('x', (r) => x(r.values[xd.key]) - 4).attr('y', (r) => y(r.values[yd.key]) - 4).attr('width', 8).attr('height', 8)
        .attr('fill', 'none').attr('stroke', css('--accent')).attr('stroke-width', 1.5);
      svg.append('text').attr('class', 'axis-label').attr('x', W - m.r).attr('y', m.t + 10).attr('text-anchor', 'end')
        .attr('fill', css('--accent')).text(`Pareto · ${dx} X · ${dy} Y · ${front.length} designs`);
    }

    sc.hl = svg.append('g').attr('pointer-events', 'none');
    sc.rows = fgRows;
    sc.delaunay = d3.Delaunay.from(fgRows, (r) => x(r.values[xd.key]), (r) => y(r.values[yd.key]));
    svg.append('rect').attr('width', W).attr('height', H).attr('fill', 'transparent')
      .on('mousemove', (ev) => {
        const [mx, my] = d3.pointer(ev);
        const i = sc.delaunay.find(mx, my); const r = sc.rows[i];
        if (r && Math.hypot(x(r.values[xd.key]) - mx, y(r.values[yd.key]) - my) < 18) {
          DE.setHover(r.id); tip.show(charts.rowTip(r), ev.clientX, ev.clientY);
        } else { if (DE.state.hover != null) DE.setHover(null); tip.hide(); }
      })
      .on('mouseleave', () => { DE.setHover(null); tip.hide(); })
      .on('click', (ev) => {
        const [mx, my] = d3.pointer(ev);
        const r = sc.rows[sc.delaunay.find(mx, my)];
        if (r && Math.hypot(x(r.values[xd.key]) - mx, y(r.values[yd.key]) - my) < 18) DE.select(r.id);
      });
    charts.scatterHighlight();
  };

  charts.scatterHighlight = function () {
    if (!sc.hl) return;
    const S = DE.state;
    sc.hl.selectAll('*').remove();
    [[S.selected, css('--text'), 7], [S.hover, css('--text-2'), 6]].forEach(([id, col, rr]) => {
      const r = id != null && S.byId.get(id);
      if (!r || !isFinite(r.values[sc.xd.key]) || !isFinite(r.values[sc.yd.key])) return;
      sc.hl.append('circle').attr('cx', sc.x(r.values[sc.xd.key])).attr('cy', sc.y(r.values[sc.yd.key])).attr('r', rr)
        .attr('fill', 'none').attr('stroke', col).attr('stroke-width', 2);
    });
  };
})(window.DE);
