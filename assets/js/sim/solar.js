/* ==========================================================================
   Paramorph — solar radiation analysis
   · Sun position: NOAA algorithm (Meeus), refraction ignored below 85° zenith
   · Clear sky: Ineichen–Perez (2002) with Linke turbidity; clouds: Kasten–Czeplak
     (1980) with the Erbs (1982) diffuse split; or measured DNI/DHI from an EPW file
   · Tilted surfaces: Hay–Davies (1980) with a 145-patch Tregenza sky, ground
     reflection, and every sun and sky ray tested against the model (BVH)
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const S = DE.solar = {}, rad = Math.PI / 180;

  /** ms: UTC timestamp. Returns zenith and azimuth (° from north, clockwise) and Earth–Sun factor. */
  S.position = function (ms, lat, lon) {
    const jd = ms / 86400000 + 2440587.5, t = (jd - 2451545) / 36525;
    const L0 = (280.46646 + t * (36000.76983 + 0.0003032 * t)) % 360, M = 357.52911 + t * (35999.05029 - 0.0001537 * t);
    const e = 0.016708634 - t * (0.000042037 + 1.267e-7 * t), sM = Math.sin(M * rad);
    const C = sM * (1.914602 - t * (0.004817 + 1.4e-5 * t)) + Math.sin(2 * M * rad) * (0.019993 - 0.000101 * t) + Math.sin(3 * M * rad) * 0.000289;
    const om = 125.04 - 1934.136 * t, lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om * rad);
    const eps = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - 0.001813 * t))) / 60) / 60 + 0.00256 * Math.cos(om * rad);
    const dec = Math.asin(Math.sin(eps * rad) * Math.sin(lam * rad)), y = Math.tan((eps / 2) * rad) ** 2;
    const eot = 4 / rad * (y * Math.sin(2 * L0 * rad) - 2 * e * sM + 4 * e * y * sM * Math.cos(2 * L0 * rad) - 0.5 * y * y * Math.sin(4 * L0 * rad) - 1.25 * e * e * Math.sin(2 * M * rad));
    const min = ((ms / 60000) % 1440 + 1440) % 1440, tst = (min + eot + 4 * lon + 2880) % 1440;
    const ha = (tst / 4 - 180) * rad, la = lat * rad;
    const cz = Math.max(-1, Math.min(1, Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha))), z = Math.acos(cz);
    const az = Math.atan2(-Math.sin(ha) * Math.cos(dec), Math.sin(dec) * Math.cos(la) - Math.cos(dec) * Math.sin(la) * Math.cos(ha));
    const R = (1.000001018 * (1 - e * e)) / (1 + e * Math.cos((M + C) * rad));
    return { zenith: z / rad, azimuth: (az / rad + 360) % 360, r2: 1 / (R * R) };
  };
  /** Unit vector towards the sun: x east, y north, z up. */
  S.vector = (p) => { const s = Math.sin(p.zenith * rad); return [s * Math.sin(p.azimuth * rad), s * Math.cos(p.azimuth * rad), Math.cos(p.zenith * rad)]; };

  /** Ineichen–Perez clear sky (W/m²). */
  S.clearSky = function (zen, r2, alt, TL) {
    if (zen >= 89.5) return { ghi: 0, dni: 0, dhi: 0 };
    const cz = Math.cos(zen * rad), I0 = 1361 * r2;
    const am = (1 / (cz + 0.50572 * Math.pow(96.07995 - zen, -1.6364))) * Math.pow(1 - 2.25577e-5 * alt, 5.25588);
    const f1 = Math.exp(-alt / 8000), f2 = Math.exp(-alt / 1250), c1 = 5.09e-5 * alt + 0.868, c2 = 3.92e-5 * alt + 0.0387;
    const ghi = c1 * I0 * cz * Math.exp(-c2 * am * (f1 + f2 * (TL - 1)));
    const b = (0.664 + 0.163 / f1) * I0 * Math.exp(-0.09 * am * (TL - 1));
    const b2 = ghi * Math.max(0, (1 - (0.1 - 0.2 * Math.exp(-TL)) / (0.1 + 0.882 / f1)) / cz);
    const dni = Math.max(0, Math.min(b, b2));
    return { ghi, dni, dhi: Math.max(0, ghi - dni * cz) };
  };
  /** Cloud cover 0–1. Kasten–Czeplak global, Erbs diffuse fraction. */
  S.cloudy = function (cs, zen, r2, cloud) {
    if (!(cloud > 0) || cs.ghi <= 0) return cs;
    const cz = Math.max(0.05, Math.cos(zen * rad)), ghi = cs.ghi * (1 - 0.75 * Math.pow(cloud, 3.4)), kt = Math.min(1, ghi / (1361 * r2 * cz));
    const fd = kt <= 0.22 ? 1 - 0.09 * kt : kt <= 0.8 ? 0.9511 - 0.1604 * kt + 4.388 * kt ** 2 - 16.638 * kt ** 3 + 12.336 * kt ** 4 : 0.165;
    const dhi = Math.min(ghi, Math.max(cs.dhi * ghi / cs.ghi, fd * ghi));
    return { ghi, dhi, dni: Math.min(cs.dni, (ghi - dhi) / cz) };
  };

  S.parseEPW = function (text) {
    const L = text.split(/\r?\n/), h = L[0].split(',');
    if (!/^LOCATION/i.test(h[0])) throw new Error('That is not an EPW weather file.');
    const rows = [];
    for (const l of L.slice(8)) { const c = l.split(','); if (c.length < 22) continue; rows.push({ m: +c[1], d: +c[2], h: +c[3], t: +c[6], dni: +c[14] < 9000 ? +c[14] : 0, dhi: +c[15] < 9000 ? +c[15] : 0, wd: +c[20], ws: +c[21] }); }
    if (rows.length < 8000) throw new Error('The EPW file does not hold a full year of hours.');
    return { city: h[1], country: h[3], lat: +h[6], lon: +h[7], tz: +h[8], alt: +h[9], rows };
  };

  /** Collects sun and diffuse energy over the period.
      o: { lat, lon, tz, alt, TL, cloud, m0, d0, m1, d1, h0, h1, epw, year }
      Returns suns [{ v, Wh, h }], diffuse Wh/m², global Wh/m² and hours. */
  S.period = function (o) {
    const Y = o.year || 2025, day0 = Date.UTC(Y, o.m0 - 1, o.d0), day1 = Date.UTC(Y, o.m1 - 1, o.d1), DAY = 86400000;
    const n = Math.round((day1 >= day0 ? day1 - day0 : day1 + 365 * DAY - day0) / DAY) + 1;
    const bins = new Map(); let iso = 0, ghi = 0, dniSum = 0, dhiSum = 0, sunH = 0, peak = 0;
    const add = (p, dni, dhi, w) => { // w = hours this sample stands for
      const c = Math.cos(p.zenith * rad); if (c <= 0.01) return;
      const A = Math.min(1, dni / (1361 * p.r2)); // Hay–Davies anisotropy index
      const Rb = Math.min(1 / Math.max(c, 0.0872), 11.5), beam = dni + A * dhi * Rb; // circumsolar part arrives as beam
      const v = S.vector(p), k = Math.round((90 - p.zenith) / 4) + ',' + Math.round(p.azimuth / 5);
      const b = bins.get(k) || { x: 0, y: 0, z: 0, Wh: 0, h: 0 }, q = beam * w + 1e-9;
      b.x += v[0] * q; b.y += v[1] * q; b.z += v[2] * q; b.Wh += beam * w; if (dni >= 120) { b.h += w; sunH += w; } bins.set(k, b);
      iso += (1 - A) * dhi * w; ghi += (dni * c + dhi) * w; dniSum += dni * w; dhiSum += dhi * w; peak = Math.max(peak, dni * c + dhi);
    };
    if (o.epw) {
      const idx = (m, d) => m * 100 + d, a = idx(o.m0, o.d0), b = idx(o.m1, o.d1);
      o.epw.rows.forEach((r) => {
        const i = idx(r.m, r.d); if (a <= b ? i < a || i > b : i < a && i > b) return;
        if (r.h - 0.5 < o.h0 || r.h - 0.5 > o.h1) return;
        add(S.position(Date.UTC(Y, r.m - 1, r.d) + (r.h - 0.5 - o.tz) * 3600000, o.lat, o.lon), r.dni, r.dhi, 1);
      });
    } else {
      const step = Math.max(1, Math.ceil(n / 73)), sub = n <= 3 ? 6 : 2; // samples per hour
      for (let i = 0; i < n; i += step) {
        const w = Math.min(step, n - i), d = day0 + (i + (w - 1) / 2) * DAY;
        for (let q = Math.round(o.h0 * sub); q < Math.round(o.h1 * sub); q++) {
          const p = S.position(Math.floor(d / DAY) * DAY + ((q + 0.5) / sub - o.tz) * 3600000, o.lat, o.lon);
          if (p.zenith >= 89.5) continue;
          const s = S.cloudy(S.clearSky(p.zenith, p.r2, o.alt, o.TL), p.zenith, p.r2, o.cloud);
          add(p, s.dni, s.dhi, w / sub);
        }
      }
    }
    const suns = [...bins.values()].filter((b) => b.Wh > 0).map((b) => { const l = Math.hypot(b.x, b.y, b.z); return { v: [b.x / l, b.y / l, b.z / l], Wh: b.Wh, h: b.h }; });
    return { suns, iso, ghi, dni: dniSum, dhi: dhiSum, sunHours: sunH, days: n, peak };
  };

  /** Tregenza sky: 145 patches { v, omega }. */
  S.sky = function () {
    const out = [], rows = [[6, 30], [18, 30], [30, 24], [42, 24], [54, 18], [66, 12], [78, 6]];
    rows.forEach(([alt, n]) => { const om = (2 * Math.PI / n) * (Math.sin((alt + 6) * rad) - Math.sin((alt - 6) * rad)); for (let i = 0; i < n; i++) { const a = (i + 0.5) * 360 / n * rad; out.push({ v: [Math.cos(alt * rad) * Math.sin(a), Math.cos(alt * rad) * Math.cos(a), Math.sin(alt * rad)], omega: om }); } });
    out.push({ v: [0, 0, 1], omega: 2 * Math.PI * (1 - Math.sin(84 * rad)) });
    return out;
  };

  /* ---------------- ray tracing worker ---------------- */
  function kernel() {
    let T, box, idx, node, nn;
    function build(tris) { // median-split BVH, leaves of up to 4 triangles
      T = tris; const n = T.length / 9; idx = new Int32Array(n); const c = new Float32Array(n * 3), lo = new Float32Array(n * 3), hi = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { idx[i] = i; for (let a = 0; a < 3; a++) { const p = T[i * 9 + a], q = T[i * 9 + 3 + a], r = T[i * 9 + 6 + a]; lo[i * 3 + a] = Math.min(p, q, r); hi[i * 3 + a] = Math.max(p, q, r); c[i * 3 + a] = (p + q + r) / 3; } }
      box = new Float32Array(Math.max(1, 4 * n) * 6); node = new Int32Array(Math.max(1, 4 * n) * 2); nn = 1;
      const go = (id, s, e) => {
        const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (let k = s; k < e; k++) for (let a = 0; a < 3; a++) { b[a] = Math.min(b[a], lo[idx[k] * 3 + a]); b[a + 3] = Math.max(b[a + 3], hi[idx[k] * 3 + a]); }
        box.set(b, id * 6);
        if (e - s <= 4) { node[id * 2] = -s - 1; node[id * 2 + 1] = e; return; }
        const d = [b[3] - b[0], b[4] - b[1], b[5] - b[2]], a = d[0] >= d[1] && d[0] >= d[2] ? 0 : d[1] >= d[2] ? 1 : 2;
        idx.subarray(s, e).sort((x, y) => c[x * 3 + a] - c[y * 3 + a]);
        const m = (s + e) >> 1, l = nn; nn += 2; node[id * 2] = l; node[id * 2 + 1] = 0; go(l, s, m); go(l + 1, m, e);
      };
      if (n) go(0, 0, n);
    }
    const st = new Int32Array(128);
    function hit(ox, oy, oz, dx, dy, dz) {
      if (!T.length) return false;
      const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12); let sp = 0; st[sp++] = 0;
      while (sp) {
        const id = st[--sp], b = id * 6;
        let t1 = (box[b] - ox) * ix, t2 = (box[b + 3] - ox) * ix, a = Math.min(t1, t2), z = Math.max(t1, t2);
        t1 = (box[b + 1] - oy) * iy; t2 = (box[b + 4] - oy) * iy; a = Math.max(a, Math.min(t1, t2)); z = Math.min(z, Math.max(t1, t2));
        t1 = (box[b + 2] - oz) * iz; t2 = (box[b + 5] - oz) * iz; a = Math.max(a, Math.min(t1, t2)); z = Math.min(z, Math.max(t1, t2));
        if (z < Math.max(a, 0) - 1e-6) continue;
        const l = node[id * 2];
        if (l >= 0) { st[sp++] = l; st[sp++] = l + 1; continue; }
        for (let k = -l - 1; k < node[id * 2 + 1]; k++) {
          const i = idx[k] * 9, e1x = T[i + 3] - T[i], e1y = T[i + 4] - T[i + 1], e1z = T[i + 5] - T[i + 2], e2x = T[i + 6] - T[i], e2y = T[i + 7] - T[i + 1], e2z = T[i + 8] - T[i + 2];
          const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-12) continue;
          const f = 1 / det, sx = ox - T[i], sy = oy - T[i + 1], sz = oz - T[i + 2], u = f * (sx * px + sy * py + sz * pz); if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = f * (dx * qx + dy * qy + dz * qz); if (v < 0 || u + v > 1) continue;
          if (f * (e2x * qx + e2y * qy + e2z * qz) > 1e-6) return true;
        }
      }
      return false;
    }
    self.onmessage = (e) => {
      const m = e.data; build(m.tris);
      const n = m.c.length / 3, Wh = new Float32Array(n), hrs = new Float32Array(n), svf = new Float32Array(n), side = new Int8Array(n).fill(1), L = m.iso / Math.PI, R = m.ghi * m.albedo / Math.PI; let last = 0;
      for (let i = 0; i < n; i++) {
        let nx = m.nn[i * 3], ny = m.nn[i * 3 + 1], nz = m.nn[i * 3 + 2];
        const x = m.c[i * 3], y = m.c[i * 3 + 1], z = m.c[i * 3 + 2];
        let best = 0, bh = 0, bs = 0; const sides = m.two ? [1, -1] : [1]; // open surfaces: report the brighter side
        for (const s of sides) {
          const ax = nx * s, ay = ny * s, az = nz * s, ox = x + ax * m.eps, oy = y + ay * m.eps, oz = z + az * m.eps; let E = 0, H = 0, F = 0;
          for (const q of m.suns) { const c = ax * q.v[0] + ay * q.v[1] + az * q.v[2]; if (c > 1e-3 && !hit(ox, oy, oz, q.v[0], q.v[1], q.v[2])) { E += q.Wh * c; H += q.h; } }
          for (const q of m.sky) {
            const h = ax * q.v[0] + ay * q.v[1], c = h + az * q.v[2], g = h - az * q.v[2];
            if (c > 0 && !hit(ox, oy, oz, q.v[0], q.v[1], q.v[2])) { E += L * c * q.omega; F += c * q.omega; }
            if (g > 0 && z > 0.02 && !hit(ox, oy, oz, q.v[0], q.v[1], -q.v[2])) E += R * g * q.omega; // ground-reflected
          }
          if (E > best) { best = E; side[i] = s; bh = H; bs = F / Math.PI; }
        }
        Wh[i] = best; hrs[i] = bh; svf[i] = bs;
        if (i - last > n / 20) { last = i; self.postMessage({ type: 'progress', id: m.id, frac: i / n }); }
      }
      self.postMessage({ type: 'done', id: m.id, Wh, hrs, svf, side }, [Wh.buffer, hrs.buffer, svf.buffer, side.buffer]);
    };
  }
  S.kernelSource = '(' + kernel.toString() + ')()';

  /** occluders: triangles; faces: { n, c, nn }. cb: { progress(frac), done({ Wh, hrs, svf }), error } */
  S.run = function (occluders, faces, per, opt, cb) {
    const nW = Math.max(1, opt.workers || 1), size = Math.ceil(faces.n / nW), ws = [], prog = new Array(nW).fill(0); let left = 0, dead = false;
    const out = { Wh: new Float32Array(faces.n), hrs: new Float32Array(faces.n), svf: new Float32Array(faces.n), side: new Int8Array(faces.n) }, sky = S.sky();
    const url = opt.makeWorker ? null : URL.createObjectURL(new Blob([S.kernelSource], { type: 'text/javascript' }));
    const stop = () => { dead = true; ws.forEach((w) => w.terminate()); if (url) URL.revokeObjectURL(url); };
    for (let k = 0; k < nW; k++) {
      // interleave faces so every worker gets a similar share of the work
      const ids = []; for (let i = k; i < faces.n; i += nW) ids.push(i);
      if (!ids.length) continue; left++;
      const c = new Float32Array(ids.length * 3), nn = new Float32Array(ids.length * 3);
      ids.forEach((i, j) => { for (let a = 0; a < 3; a++) { c[j * 3 + a] = faces.c[i * 3 + a]; nn[j * 3 + a] = faces.nn[i * 3 + a]; } });
      const w = opt.makeWorker ? opt.makeWorker() : new Worker(url); ws.push(w);
      w.onerror = (e) => { if (!dead) { stop(); cb.error(e.message || 'Worker error'); } };
      w.onmessage = (e) => {
        const m = e.data; if (dead) return;
        if (m.type === 'progress') { prog[k] = m.frac; cb.progress && cb.progress(prog.reduce((a, b) => a + b, 0) / nW); return; }
        ids.forEach((i, j) => { out.Wh[i] = m.Wh[j]; out.hrs[i] = m.hrs[j]; out.svf[i] = m.svf[j]; out.side[i] = m.side[j]; });
        prog[k] = 1; if (!--left) { stop(); cb.done(out); }
      };
      w.postMessage({ id: k, tris: occluders, c, nn, suns: per.suns, sky, iso: per.iso, ghi: per.ghi, albedo: opt.albedo, eps: opt.eps, two: opt.twoSided !== false });
    }
    return { stop };
  };
})(window.DE = window.DE || {});
