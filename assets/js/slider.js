/* ==========================================================================
   Paramorph — dual-thumb range slider with a live histogram
   Discrete dimensions (≤ 16 distinct values) snap to their values and get
   tappable value labels; continuous dimensions slide freely.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const { esc, fmt } = DE.util;
  const BINS = 24;

  class RangeSlider {
    constructor(host, dim, opts) {
      this.host = host; this.dim = dim; this.opts = opts;
      this.discrete = dim.uniques.length <= 16;
      this.vals = this.discrete ? dim.uniques.slice() : null;
      this.value = null; // null = full range, else [lo, hi] in data units
      this.build();
    }

    get domain() { return DE.scaleDomain(this.dim); }

    // data value -> 0..1
    pos(v) {
      if (this.discrete) {
        const n = this.vals.length;
        let i = this.vals.indexOf(v);
        if (i < 0) i = d3.bisectLeft(this.vals, v);
        return n < 2 ? 0.5 : Math.max(0, Math.min(1, i / (n - 1)));
      }
      const [a, b] = this.domain;
      return b === a ? 0.5 : Math.max(0, Math.min(1, (v - a) / (b - a)));
    }
    // 0..1 -> data value
    at(t) {
      if (this.discrete) return this.vals[Math.round(t * (this.vals.length - 1))];
      const [a, b] = this.domain;
      const v = a + t * (b - a);
      const step = Math.pow(10, Math.floor(Math.log10(Math.abs(b - a) || 1)) - 2);
      return Math.round(v / step) * step;
    }

    build() {
      const d = this.dim;
      this.host.className = 'rs';
      this.host.innerHTML = `
        <div class="rs__head">
          <span class="rs__name" title="Colour by ${esc(d.label)}">${esc(d.label)}</span>
          <span class="rs__val">Any</span>
        </div>
        <div class="rs__hist" aria-hidden="true"></div>
        <div class="rs__track">
          <div class="rs__rail"></div><div class="rs__fill"></div>
          <button class="rs__thumb" data-t="0" role="slider" aria-label="${esc(d.label)} minimum"></button>
          <button class="rs__thumb" data-t="1" role="slider" aria-label="${esc(d.label)} maximum"></button>
        </div>
        <div class="rs__ticks"></div>`;
      this.el = {
        name: this.host.querySelector('.rs__name'), val: this.host.querySelector('.rs__val'),
        hist: this.host.querySelector('.rs__hist'), track: this.host.querySelector('.rs__track'),
        fill: this.host.querySelector('.rs__fill'), thumbs: [...this.host.querySelectorAll('.rs__thumb')],
        ticks: this.host.querySelector('.rs__ticks')
      };
      this.el.hist.style.position = 'relative';
      this.el.name.addEventListener('click', () => this.opts.onName && this.opts.onName(d.key));

      // histogram bars
      const n = this.discrete ? this.vals.length : BINS;
      this.bars = [];
      for (let i = 0; i < n; i++) {
        const bar = document.createElement('i');
        bar.appendChild(document.createElement('b'));
        bar.style.position = 'absolute'; bar.style.bottom = '0';
        if (this.discrete) {
          const p = n < 2 ? 50 : (i / (n - 1)) * 100;
          bar.style.left = `calc(${p}% - 2px)`; bar.style.width = '4px';
        } else {
          bar.style.left = (i / n) * 100 + '%'; bar.style.width = `calc(${100 / n}% - 2px)`;
        }
        this.el.hist.appendChild(bar); this.bars.push(bar);
      }

      // ticks
      if (this.discrete) {
        const show = this.vals.length <= 7 ? this.vals.map((_, i) => i) : [0, Math.round((this.vals.length - 1) / 2), this.vals.length - 1]
          .concat(this.vals.length <= 10 ? this.vals.map((_, i) => i) : []).filter((v, i, a) => a.indexOf(v) === i);
        this.el.ticks.innerHTML = show.sort((a, b) => a - b).map((i) =>
          `<button class="rs__tick" data-i="${i}" style="left:${this.vals.length < 2 ? 50 : (i / (this.vals.length - 1)) * 100}%" title="Show only ${esc(fmt(this.vals[i]))}">${esc(fmt(this.vals[i]))}</button>`).join('');
        this.el.ticks.addEventListener('click', (e) => {
          const b = e.target.closest('.rs__tick'); if (!b) return;
          const v = this.vals[+b.dataset.i];
          const locked = this.value && this.value[0] === v && this.value[1] === v;
          this.set(locked ? null : [v, v], true);
        });
      } else {
        const [a, b] = this.domain;
        this.el.ticks.innerHTML = `<span class="rs__tick" style="left:0;transform:none;cursor:default">${esc(fmt(a))}</span><span class="rs__tick" style="left:auto;right:0;transform:none;cursor:default">${esc(fmt(b))}</span>`;
      }

      // pointer interaction
      const track = this.el.track;
      let active = null, raf = 0;
      const tFromEvent = (e) => { const r = track.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
      const move = (e) => {
        const t = tFromEvent(e);
        const cur = this.current();
        let lo = cur[0], hi = cur[1];
        const v = this.at(t);
        if (active === 0) lo = Math.min(v, hi); else hi = Math.max(v, lo);
        this.set([lo, hi], false);
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => this.emit());
      };
      track.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const t = tFromEvent(e);
        const cur = this.current();
        const p0 = this.pos(cur[0]), p1 = this.pos(cur[1]);
        active = e.target.classList.contains('rs__thumb') ? +e.target.dataset.t : (Math.abs(t - p0) <= Math.abs(t - p1) ? 0 : 1);
        if (p0 === p1 && !e.target.classList.contains('rs__thumb')) active = t < p0 ? 0 : 1;
        this.el.thumbs[active].classList.add('is-drag');
        this.el.thumbs[active].focus({ preventScroll: true });
        track.setPointerCapture(e.pointerId);
        move(e);
        e.preventDefault();
      });
      track.addEventListener('pointermove', (e) => { if (active != null) move(e); });
      const end = () => { if (active == null) return; this.el.thumbs[active].classList.remove('is-drag'); active = null; this.emit(); };
      track.addEventListener('pointerup', end);
      track.addEventListener('pointercancel', end);

      // keyboard
      this.el.thumbs.forEach((th, idx) => th.addEventListener('keydown', (e) => {
        const keys = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -5, PageUp: 5 };
        if (!(e.key in keys) && e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const cur = this.current();
        let t = this.pos(cur[idx]);
        const step = this.discrete ? 1 / Math.max(1, this.vals.length - 1) : 0.01;
        if (e.key === 'Home') t = 0; else if (e.key === 'End') t = 1; else t += keys[e.key] * step;
        t = Math.max(0, Math.min(1, t));
        const v = this.at(t);
        const next = idx === 0 ? [Math.min(v, cur[1]), cur[1]] : [cur[0], Math.max(v, cur[0])];
        this.set(next, true);
      }));
    }

    current() {
      if (this.value) return this.value;
      return this.discrete ? [this.vals[0], this.vals[this.vals.length - 1]] : this.domain;
    }

    // value: null | [lo, hi]; emit: whether to notify
    set(value, emit) {
      if (value) {
        let [lo, hi] = value;
        if (this.discrete) {
          // snap an arbitrary range (e.g. from a chart brush) onto the discrete values inside it
          const inside = this.vals.filter((v) => v >= lo - 1e-9 && v <= hi + 1e-9);
          if (inside.length) { lo = inside[0]; hi = inside[inside.length - 1]; }
          if (lo === this.vals[0] && hi === this.vals[this.vals.length - 1]) value = null; else value = [lo, hi];
        } else {
          const [a, b] = this.domain;
          if (lo <= a && hi >= b) value = null; else value = [lo, hi];
        }
      }
      this.value = value;
      this.render();
      if (emit) this.emit();
    }

    emit() { this.opts.onChange && this.opts.onChange(this.dim.key, this.value); }

    render() {
      const [lo, hi] = this.current();
      const p0 = this.pos(lo) * 100, p1 = this.pos(hi) * 100;
      this.el.thumbs[0].style.left = p0 + '%';
      this.el.thumbs[1].style.left = p1 + '%';
      this.el.fill.style.left = p0 + '%';
      this.el.fill.style.width = Math.max(0, p1 - p0) + '%';
      this.el.thumbs[0].setAttribute('aria-valuetext', fmt(lo));
      this.el.thumbs[1].setAttribute('aria-valuetext', fmt(hi));
      this.el.thumbs[0].style.zIndex = p0 > 90 ? 2 : 1;
      this.host.classList.toggle('is-active', !!this.value);
      this.el.val.textContent = !this.value ? 'Any' : lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}`;
      this.el.ticks.querySelectorAll('.rs__tick[data-i]').forEach((t) => {
        const v = this.vals[+t.dataset.i];
        t.classList.toggle('is-in', v >= lo && v <= hi);
        t.classList.toggle('is-lock', !!this.value && lo === hi && v === lo);
      });
      this.bars.forEach((bar, i) => {
        let inRange;
        if (this.discrete) inRange = this.vals[i] >= lo && this.vals[i] <= hi;
        else { const a = i / BINS, b = (i + 1) / BINS; inRange = b > this.pos(lo) - 1e-9 && a < this.pos(hi) + 1e-9; }
        bar.classList.toggle('is-out', !inRange);
      });
    }

    // all: values from every design in play; cross: values passing the other filters
    setCounts(all, cross) {
      const n = this.bars.length;
      const bin = (v) => {
        if (!isFinite(v)) return -1;
        if (this.discrete) return this.vals.indexOf(v);
        return Math.min(n - 1, Math.max(0, Math.floor(this.pos(v) * n)));
      };
      const ca = new Array(n).fill(0), cc = new Array(n).fill(0);
      all.forEach((v) => { const i = bin(v); if (i >= 0) ca[i]++; });
      cross.forEach((v) => { const i = bin(v); if (i >= 0) cc[i]++; });
      const max = Math.max(1, ...ca);
      this.bars.forEach((bar, i) => {
        bar.style.height = (ca[i] ? Math.max(8, (ca[i] / max) * 100) : 0) + '%';
        bar.firstChild.style.height = ca[i] ? (cc[i] / ca[i]) * 100 + '%' : '0';
        bar.title = `${cc[i]} of ${ca[i]}`;
      });
      this.el.name.classList.toggle('is-color', DE.state.colorBy === this.dim.key);
    }
  }

  DE.RangeSlider = RangeSlider;
})(window.DE);
