/* ==========================================================================
   Paramorph — wind simulation
   Large-eddy simulation with the lattice Boltzmann method:
   · D3Q19 lattice, regularised BGK collision, Smagorinsky sub-grid model
   · Atmospheric boundary layer inflow and turbulence, EN 1991-1-4 §4.3–4.4
   · Synthetic inflow turbulence from random Fourier modes, von Karman spectrum
   · Rough-ground log-law wall model, half-way bounce-back on buildings
   · Loads by momentum exchange on every solid link
   · Runs on the processor (here) or the graphics card (wind-gpu.js)
   The domain is cut into slabs along the wind; each slab runs in its own worker.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const W = DE.wind = {};

  /* ---------------- atmosphere ---------------- */
  W.TERRAIN = {
    '0': { label: '0 · Open sea, coast', z0: 0.003, zmin: 1 },
    'I': { label: 'I · Lake, flat open land', z0: 0.01, zmin: 1 },
    'II': { label: 'II · Low vegetation, farmland', z0: 0.05, zmin: 2 },
    'III': { label: 'III · Suburb, village, forest', z0: 0.3, zmin: 5 },
    'IV': { label: 'IV · Dense city', z0: 1.0, zmin: 10 }
  };
  /** Air density from temperature (°C) and altitude (m): ISA pressure + ideal gas. */
  W.airDensity = (tC, alt) => 101325 * Math.pow(1 - 2.25577e-5 * alt, 5.25588) / (287.05 * (tC + 273.15));
  /** Kinematic viscosity from Sutherland's law. */
  W.airViscosity = (tC, alt) => { const T = tC + 273.15; return 1.458e-6 * Math.pow(T, 1.5) / (T + 110.4) / W.airDensity(tC, alt); };
  /** Terrain factor k_r, EN 1991-1-4 (4.5). Also the ratio σ_v/v_b, (4.6). */
  W.kr = (T) => 0.19 * Math.pow(T.z0 / 0.05, 0.07);
  /** Mean velocity ratio v_m(z)/v_b, EN 1991-1-4 (4.3)–(4.5). v_b: 10-min mean at 10 m, terrain II.
      The code holds the profile constant below z_min; here the log law runs down to the ground,
      ln((z+z0)/z0), which is in equilibrium with the rough-ground stress and gives realistic street-level wind. */
  W.cr = (z, T) => W.kr(T) * Math.log((z + T.z0) / T.z0);
  /** Turbulence intensity I_v(z), EN 1991-1-4 (4.7). */
  W.Iv = (z, T) => 1 / Math.log(Math.max(z, T.zmin) / T.z0);
  /** Turbulent length scale L(z), EN 1991-1-4 annex B.1. */
  W.Lt = (z, T) => 300 * Math.pow(Math.min(200, Math.max(z, T.zmin)) / 200, 0.67 + 0.05 * Math.log(T.z0));
  /** Lawson-type bands by mean speed (m/s), as used in the City of London guidelines. */
  W.COMFORT = [[2.5, 'Frequent sitting'], [4, 'Occasional sitting'], [6, 'Standing'], [8, 'Walking'], [Infinity, 'Uncomfortable']];
  W.comfort = (v) => W.COMFORT.find((c) => v <= c[0])[1];

  /* ---------------- domain ---------------- */
  /** tris: model triangles in metres, ground at z = 0, already filtered.
      opt: { dir (° from north the wind comes from), north (°), cells, domain (scale) , terrain, turbulence } */
  W.prepare = function (tris, opt) {
    const G = DE.simGeometry, rad = Math.PI / 180;
    // rotate the model so that the wind blows along +x
    const to = [-Math.sin((opt.dir + (opt.north || 0)) * rad), -Math.cos((opt.dir + (opt.north || 0)) * rad)];
    const ang = -Math.atan2(to[1], to[0]);
    let t = G.transform(tris, ang);
    let b = G.bounds(t);
    const H = Math.max(b.hi[2], 0.1), B = b.size[1], D = b.size[0];
    const L = Math.max(Math.min(B, 2 * H), 0.35 * Math.max(H, B)), k = opt.domain || 1;
    const up = 2.5 * L * k, down = 6 * L * k, side = 2.6 * L * k, top = 2.2 * L * k;
    const X = up + D + down, Y = B + 2 * side, Z = H + top;
    let h = Math.cbrt((X * Y * Z) / opt.cells);
    const nz = Math.max(16, Math.round(Z / h)); h = Z / nz;
    const nx = Math.round(X / h), ny = Math.round(Y / h);
    t = G.transform(tris, ang, [up - b.lo[0], side - b.lo[1] + (ny * h - Y) / 2, 0]);
    b = G.bounds(t);
    const vox = G.voxelize(t, { nx, ny, nz, h, ox: 0, oy: 0, oz: 0 });
    const cells = vox.cells;
    let frontal = 0, solid = 0;
    for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) { let s = 0; for (let x = 0; x < nx; x++) if (cells[(x * ny + y) * nz + z]) { s = 1; solid++; } frontal += s; }
    return { tris: t, cells, nx, ny, nz, h, H, B, D, L, ang, shift: [up - G.bounds(G.transform(tris, ang)).lo[0], side - G.bounds(G.transform(tris, ang)).lo[1] + (ny * h - Y) / 2],
      frontal: frontal * h * h, blockage: frontal / (ny * nz), solid, cross: Math.round(Math.min(B, H) / h), base: [b.lo[0] + D / 2, b.lo[1] + B / 2] };
  };

  /** Random Fourier modes for the inflow. mc, ms: σ-weighted plane averages, so the net mass flux can stay constant. */
  W.turbulence = function (ny, nz, turb, sigma) {
    let s = 12345; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const M = 36, L = turb.L, kmin = 0.6 / L, kmax = Math.PI / 2.5, modes = []; let e = 0;
    for (let n = 0; n < M; n++) {
      const k = kmin * Math.pow(kmax / kmin, (n + rnd()) / M), dk = k * Math.log(kmax / kmin) / M;
      const kl = k * L, E = Math.pow(kl, 4) / Math.pow(1 + kl * kl, 17 / 6) * dk; // von Karman energy spectrum
      const c = 2 * rnd() - 1, ph = 2 * Math.PI * rnd(), r = Math.sqrt(1 - c * c), d = [r * Math.cos(ph), r * Math.sin(ph), c];
      const a = 2 * Math.PI * rnd(), t = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
      let p = [d[1] * t[2] - d[2] * t[1], d[2] * t[0] - d[0] * t[2], d[0] * t[1] - d[1] * t[0]]; const pl = Math.hypot(...p); p = p.map((v) => v / pl);
      const q = [d[1] * p[2] - d[2] * p[1], d[2] * p[0] - d[0] * p[2], d[0] * p[1] - d[1] * p[0]];
      modes.push({ kx: d[0] * k, ky: d[1] * k, kz: d[2] * k, a: [0, 1, 2].map((i) => p[i] * Math.cos(a) + q[i] * Math.sin(a)), E, ph: 2 * Math.PI * rnd() }); e += E;
    }
    const v = [0, 0, 0]; modes.forEach((n) => { n.A = Math.sqrt(n.E / e); n.a.forEach((x, i) => { v[i] += 0.5 * (x * n.A) ** 2; }); });
    modes.forEach((n) => { n.mc = 0; n.ms = 0; for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) { const p = n.ky * y + n.kz * z + n.ph; n.mc += sigma[z] * Math.cos(p); n.ms += sigma[z] * Math.sin(p); } n.mc /= ny * nz; n.ms /= ny * nz; });
    return { modes, k: [1, 0.78, 0.55].map((r, i) => r / Math.sqrt(v[i])), Uc: turb.Uc };
  };

  /* ---------------- solver kernel (runs in a worker) ---------------- */
  function kernel() {
    const w0 = 1 / 3, w1 = 1 / 18, w2 = 1 / 36;
    const cx = [0, 1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0];
    const cy = [0, 0, 0, 1, -1, 0, 0, 1, -1, -1, 1, 0, 0, 0, 0, 1, -1, 1, -1];
    const cz = [0, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0, 1, -1, -1, 1, 1, -1, -1, 1];
    const op = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17];
    const wt = (q) => (q === 0 ? w0 : q < 7 ? w1 : w2);
    const RIGHT = [1, 7, 9, 11, 13], LEFT = [2, 8, 10, 12, 14];
    let P, nx, ny, nz, NY, NZ, SX, N, f, g, flag, step = 0, stop = false, paused = false;
    let near, gcoef, tauAdd, avg, nAvg = 0, load, loadT, cAll;
    let fromL = [], fromR = [], spare = [];
    const o = new Int32Array(19);

    self.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'init') { init(m); }
      if (m.type === 'stop') { stop = true; }
      if (m.type === 'finish') { P.steps = Math.min(P.steps, m.step); }
    };

    function init(m) {
      P = m; nx = m.nx; ny = m.ny; nz = m.nz; NY = ny + 2; NZ = nz + 2; SX = NY * NZ; N = (nx + 2) * SX;
      for (let q = 0; q < 19; q++) o[q] = cx[q] * SX + cy[q] * NZ + cz[q];
      f = Array.from({ length: 19 }, () => new Float32Array(N)); g = Array.from({ length: 19 }, () => new Float32Array(N));
      // flags with ghost layers: m.solid holds nx+2 layers of ny*nz
      flag = new Uint8Array(N);
      for (let x = 0; x < nx + 2; x++) for (let y = 0; y < NY; y++) for (let z = 0; z < NZ; z++) {
        const yy = Math.min(ny, Math.max(1, y)) - 1, zz = Math.min(nz, Math.max(1, z)) - 1;
        if (m.solid[(x * ny + yy) * nz + zz]) flag[x * SX + y * NZ + z] = 2;
      }
      near = [];
      for (let x = 1; x <= nx; x++) for (let y = 1; y <= ny; y++) for (let z = 1; z <= nz; z++) {
        const i = x * SX + y * NZ + z; if (flag[i] === 2) continue;
        for (let q = 1; q < 19; q++) if (flag[i + o[q]] === 2) { flag[i] = 1; near.push(i); break; }
      }
      // start from the undisturbed profile
      for (let x = 0; x < nx + 2; x++) for (let y = 0; y < NY; y++) for (let z = 0; z < NZ; z++) {
        const i = x * SX + y * NZ + z; if (flag[i] === 2) continue;
        const u = m.profile[Math.min(nz, Math.max(1, z)) - 1];
        for (let q = 0; q < 19; q++) { const cu = cx[q] * u; f[q][i] = wt(q) * (3 * cu + 4.5 * cu * cu - 1.5 * u * u); }
      }
      // sponge: extra relaxation time towards the outlet damps reflections
      tauAdd = new Float32Array(nx + 2);
      for (let x = 1; x <= nx; x++) { const s = (m.x0 + x - 0.92 * m.NX) / (0.08 * m.NX); if (s > 0) tauAdd[x] = 0.25 * s * s; }
      gcoef = m.gcoef; avg = Array.from({ length: 5 }, () => new Float32Array(nx * ny * nz));
      load = new Float64Array(nz * 3 + 1); loadT = new Float64Array(3);
      if (m.first && m.turb) initTurb(m);
      if (m.left) m.left.onmessage = (e) => { fromL.push(e.data); go(); };
      if (m.right) m.right.onmessage = (e) => { fromR.push(e.data); go(); };
      const ch = new MessageChannel(); ch.port1.onmessage = tick; self._tick = () => ch.port2.postMessage(0);
      sendHalo(); go();
    }

    /* synthetic turbulence: u'(x,t) = Σ a_n cos(k_n·x + φ_n), a_n ⟂ k_n, frozen flow convected with Uc */
    let T = null;
    const makeTurbulence = TURBULENCE_SOURCE;
    function initTurb(m) {
      const t = makeTurbulence(ny, nz, m.turb, m.turb.sigma);
      const C = t.modes.map((n) => { const c = new Float32Array(ny * nz), z = new Float32Array(ny * nz); for (let y = 0; y < ny; y++) for (let k = 0; k < nz; k++) { const p = n.ky * y + n.kz * k + n.ph; c[y * nz + k] = Math.cos(p); z[y * nz + k] = Math.sin(p); } return [c, z]; });
      T = { ...t, C, u: [0, 1, 2].map(() => new Float32Array(ny * nz)), sig: m.turb.sigma };
    }
    function updateTurb() {
      const n = ny * nz;
      for (let d = 0; d < 3; d++) T.u[d].fill(0);
      T.modes.forEach((m, j) => {
        const w = -m.kx * T.Uc * step, cw = Math.cos(w) * m.A, sw = Math.sin(w) * m.A, C = T.C[j][0], S = T.C[j][1];
        const a0 = m.a[0], a1 = m.a[1], a2 = m.a[2], A = T.u[0], B = T.u[1], D = T.u[2];
        for (let i = 0; i < n; i++) { const v = C[i] * cw - S[i] * sw; A[i] += a0 * v; B[i] += a1 * v; D[i] += a2 * v; }
      });
      for (let d = 0; d < 3; d++) {
        const A = T.u[d], k = T.k[d]; let mean = 0;
        for (let i = 0; i < n; i++) { A[i] *= k * T.sig[i % nz]; mean += A[i]; }
        if (d === 0) { mean /= n; for (let i = 0; i < n; i++) A[i] -= mean; } // no net mass-flux pulsation
      }
    }

    function sendHalo() {
      const pack = (x, Q) => { const b = spare.pop() || new Float32Array(5 * SX); for (let k = 0; k < 5; k++) b.set(f[Q[k]].subarray(x * SX, (x + 1) * SX), k * SX); return b; };
      if (P.left) { const b = pack(1, LEFT); P.left.postMessage(b, [b.buffer]); }
      if (P.right) { const b = pack(nx, RIGHT); P.right.postMessage(b, [b.buffer]); }
    }
    function fillGhosts() {
      if (P.left) { const b = fromL.shift(); for (let k = 0; k < 5; k++) f[RIGHT[k]].set(b.subarray(k * SX, (k + 1) * SX), 0); spare.push(b); }
      else { // inlet: equilibrium at the prescribed velocity, density from the first cell
        if (T && step % 2 === 0) updateTurb();
        for (let y = 1; y <= ny; y++) for (let z = 1; z <= nz; z++) {
          const i = y * NZ + z, j = i + SX, c = (y - 1) * nz + z - 1; let r = 0;
          for (let q = 0; q < 19; q++) r += f[q][j];
          let ux = P.profile[z - 1], uy = 0, uz = 0; if (T) { ux += T.u[0][c]; uy = T.u[1][c]; uz = T.u[2][c]; }
          const uu = 1.5 * (ux * ux + uy * uy + uz * uz);
          for (let k = 0; k < 5; k++) { const q = RIGHT[k], cu = cx[q] * ux + cy[q] * uy + cz[q] * uz; f[q][i] = wt(q) * (r + 3 * cu + 4.5 * cu * cu - uu); }
        }
      }
      if (P.right) { const b = fromR.shift(); for (let k = 0; k < 5; k++) f[LEFT[k]].set(b.subarray(k * SX, (k + 1) * SX), (nx + 1) * SX); spare.push(b); }
      else { // outlet: constant pressure, zero-gradient for the rest
        for (let y = 1; y <= ny; y++) for (let z = 1; z <= nz; z++) {
          const i = (nx + 1) * SX + y * NZ + z, j = i - SX; let r = 0;
          for (let q = 0; q < 19; q++) r += f[q][j];
          for (let k = 0; k < 5; k++) { const q = LEFT[k]; f[q][i] = f[q][j] - wt(q) * r; }
        }
      }
      // sides, top and ground reflect specularly (the ground adds a log-law stress in the collision)
      const mir = (a, b, i, j) => { f[a][i] = f[b][j]; };
      for (let x = 0; x < nx + 2; x++) {
        for (let z = 1; z <= nz; z++) {
          let i = x * SX + z, j = i + NZ; mir(3, 4, i, j); mir(7, 9, i, j); mir(10, 8, i, j); mir(15, 18, i, j); mir(17, 16, i, j);
          i = x * SX + (ny + 1) * NZ + z; j = i - NZ; mir(4, 3, i, j); mir(9, 7, i, j); mir(8, 10, i, j); mir(18, 15, i, j); mir(16, 17, i, j);
        }
        for (let y = 0; y < NY; y++) {
          let i = x * SX + y * NZ, j = i + 1; mir(5, 6, i, j); mir(11, 13, i, j); mir(14, 12, i, j); mir(15, 17, i, j); mir(18, 16, i, j);
          i += nz + 1; j = i - 1; mir(6, 5, i, j); mir(13, 11, i, j); mir(12, 14, i, j); mir(17, 15, i, j); mir(16, 18, i, j);
        }
      }
    }

    function collideStream() {
      const [f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11, f12, f13, f14, f15, f16, f17, f18] = f;
      const [h0, h1, h2, h3, h4, h5, h6, h7, h8, h9, h10, h11, h12, h13, h14, h15, h16, h17, h18] = g;
      const sx = SX, sy = NZ, cs2 = 18 * Math.SQRT2 * P.Cs * P.Cs, NZz = nz, G2 = new Float64Array(19), gc = gcoef;
      for (let x = 1; x <= nx; x++) {
        const tau0 = P.tau0 + tauAdd[x];
        for (let y = 1; y <= ny; y++) {
          const row = x * sx + y * sy;
          for (let z = 1; z <= NZz; z++) {
            const i = row + z, fl = flag[i]; if (fl === 2) continue;
            let a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12, a13, a14, a15, a16, a17, a18;
            if (fl === 0) {
              a0 = f0[i]; a1 = f1[i - sx]; a2 = f2[i + sx]; a3 = f3[i - sy]; a4 = f4[i + sy]; a5 = f5[i - 1]; a6 = f6[i + 1];
              a7 = f7[i - sx - sy]; a8 = f8[i + sx + sy]; a9 = f9[i - sx + sy]; a10 = f10[i + sx - sy];
              a11 = f11[i - sx - 1]; a12 = f12[i + sx + 1]; a13 = f13[i - sx + 1]; a14 = f14[i + sx - 1];
              a15 = f15[i - sy - 1]; a16 = f16[i + sy + 1]; a17 = f17[i - sy + 1]; a18 = f18[i + sy - 1];
            } else {
              G2[0] = f0[i];
              for (let q = 1; q < 19; q++) {
                const s = i - o[q];
                if (flag[s] === 2) { // half-way bounce-back + momentum exchange
                  const v = f[op[q]][i]; G2[q] = v;
                  const k = (z - 1) * 3, F0 = -2 * v * cx[q], F1 = -2 * v * cy[q], F2 = -2 * v * cz[q];
                  load[k] += F0; load[k + 1] += F1; load[k + 2] += F2;
                  load[NZz * 3] += (P.x0 + x - 0.5 - P.bx) * F1 - (y - 0.5 - P.by) * F0;
                  loadT[0] += F0; loadT[1] += F1; loadT[2] += F2;
                } else G2[q] = f[q][s];
              }
              a0 = G2[0]; a1 = G2[1]; a2 = G2[2]; a3 = G2[3]; a4 = G2[4]; a5 = G2[5]; a6 = G2[6]; a7 = G2[7]; a8 = G2[8]; a9 = G2[9]; a10 = G2[10]; a11 = G2[11]; a12 = G2[12]; a13 = G2[13]; a14 = G2[14]; a15 = G2[15]; a16 = G2[16]; a17 = G2[17]; a18 = G2[18];
            }
            const r = a0 + a1 + a2 + a3 + a4 + a5 + a6 + a7 + a8 + a9 + a10 + a11 + a12 + a13 + a14 + a15 + a16 + a17 + a18;
            const jx = a1 - a2 + a7 - a8 + a9 - a10 + a11 - a12 + a13 - a14;
            const jy = a3 - a4 + a7 - a8 - a9 + a10 + a15 - a16 + a17 - a18;
            const jz = a5 - a6 + a11 - a12 - a13 + a14 + a15 - a16 - a17 + a18;
            const xx = jx * jx, yy = jy * jy, zz = jz * jz, r3 = r / 3;
            // non-equilibrium stress
            const pxx = a1 + a2 + a7 + a8 + a9 + a10 + a11 + a12 + a13 + a14 - r3 - xx;
            const pyy = a3 + a4 + a7 + a8 + a9 + a10 + a15 + a16 + a17 + a18 - r3 - yy;
            const pzz = a5 + a6 + a11 + a12 + a13 + a14 + a15 + a16 + a17 + a18 - r3 - zz;
            const pxy = a7 + a8 - a9 - a10 - jx * jy, pxz = a11 + a12 - a13 - a14 - jx * jz, pyz = a15 + a16 - a17 - a18 - jy * jz;
            const Q = Math.sqrt(pxx * pxx + pyy * pyy + pzz * pzz + 2 * (pxy * pxy + pxz * pxz + pyz * pyz));
            const om = 1 - 2 / (tau0 + Math.sqrt(tau0 * tau0 + cs2 * Q));
            const Pxx = 4.5 * (xx + om * pxx), Pyy = 4.5 * (yy + om * pyy), Pzz = 4.5 * (zz + om * pzz);
            const Pxy = 9 * (jx * jy + om * pxy), Pxz = 9 * (jx * jz + om * pxz), Pyz = 9 * (jy * jz + om * pyz);
            const A = r - 1.5 * (xx + yy + zz + om * (pxx + pyy + pzz));
            let X = 3 * jx, Y = 3 * jy; const Z = 3 * jz;
            if (z === 1) { const d = 1 - gc * Math.sqrt(xx + yy); X *= d; Y *= d; } // ground stress τ = ρ u*²
            const A1 = w1 * A, A2 = w2 * A;
            h0[i] = w0 * A;
            let c = A1 + w1 * Pxx, d = w1 * X; h1[i] = c + d; h2[i] = c - d;
            c = A1 + w1 * Pyy; d = w1 * Y; h3[i] = c + d; h4[i] = c - d;
            c = A1 + w1 * Pzz; d = w1 * Z; h5[i] = c + d; h6[i] = c - d;
            let s = A2 + w2 * (Pxx + Pyy); c = s + w2 * Pxy; d = w2 * (X + Y); h7[i] = c + d; h8[i] = c - d;
            c = s - w2 * Pxy; d = w2 * (X - Y); h9[i] = c + d; h10[i] = c - d;
            s = A2 + w2 * (Pxx + Pzz); c = s + w2 * Pxz; d = w2 * (X + Z); h11[i] = c + d; h12[i] = c - d;
            c = s - w2 * Pxz; d = w2 * (X - Z); h13[i] = c + d; h14[i] = c - d;
            s = A2 + w2 * (Pyy + Pzz); c = s + w2 * Pyz; d = w2 * (Y + Z); h15[i] = c + d; h16[i] = c - d;
            c = s - w2 * Pyz; d = w2 * (Y - Z); h17[i] = c + d; h18[i] = c - d;
          }
        }
      }
      const t = f; f = g; g = t;
    }

    function moments(add) { // macroscopic fields; add → running averages, otherwise a snapshot
      const out = add ? avg : Array.from({ length: 4 }, () => new Float32Array(nx * ny * nz));
      const [f0, f1, f2, f3, f4, f5, f6, f7, f8, f9, f10, f11, f12, f13, f14, f15, f16, f17, f18] = f;
      const [U, V, R, D, S] = [out[0], out[1], out[2], out[3], out[4]];
      for (let x = 1; x <= nx; x++) for (let y = 1; y <= ny; y++) {
        const row = x * SX + y * NZ, c = ((x - 1) * ny + y - 1) * nz - 1;
        for (let z = 1; z <= nz; z++) {
          const i = row + z, k = c + z; if (flag[i] === 2) continue;
          const p7 = f7[i], p8 = f8[i], p9 = f9[i], p10 = f10[i], p11 = f11[i], p12 = f12[i], p13 = f13[i], p14 = f14[i], p15 = f15[i], p16 = f16[i], p17 = f17[i], p18 = f18[i];
          const u = f1[i] - f2[i] + p7 - p8 + p9 - p10 + p11 - p12 + p13 - p14, v = f3[i] - f4[i] + p7 - p8 - p9 + p10 + p15 - p16 + p17 - p18, w = f5[i] - f6[i] + p11 - p12 - p13 + p14 + p15 - p16 - p17 + p18;
          U[k] += u; V[k] += v; R[k] += w;
          D[k] += (f0[i] + f1[i] + f2[i] + f3[i] + f4[i] + f5[i] + f6[i] + p7 + p8 + p9 + p10 + p11 + p12 + p13 + p14 + p15 + p16 + p17 + p18) / 3;
          if (add) S[k] += u * u + v * v + w * w;
        }
      }
      if (add) nAvg++;
      return out;
    }

    function go() { if ((!P.left || fromL.length) && (!P.right || fromR.length)) { if (!P.left && !P.right) self._tick(); else tick(); } }
    function tick() {
      if (stop) { self.close && self.close(); return; }
      if ((P.left && !fromL.length) || (P.right && !fromR.length)) return;
      fillGhosts(); collideStream(); step++;
      if (step > P.spin && step % 4 === 0) moments(true);
      if (step === P.spin) load.fill(0);
      if (step % P.every === 0 || step === P.steps) {
        const m = { type: 'progress', id: P.id, step, load: Array.from(loadT) }; loadT.fill(0);
        if (step % P.snap === 0 && step < P.steps) { m.field = moments(false); if (!(m.field[0][m.field[0].length >> 1] < 10)) m.bad = true; }
        self.postMessage(m, m.field ? m.field.map((a) => a.buffer) : []);
      }
      if (step >= P.steps) {
        avg.forEach((a) => { for (let i = 0; i < a.length; i++) a[i] /= nAvg || 1; });
        const n = Math.max(1, step - P.spin);
        self.postMessage({ type: 'done', id: P.id, step, field: avg, load: Array.from(load, (v) => v / n) }, avg.map((a) => a.buffer)); return;
      }
      sendHalo();
      if (!P.left && !P.right) self._tick(); else if ((!P.left || fromL.length) && (!P.right || fromR.length)) self._tick();
    }
  }
  W.kernelSource = ('(' + kernel.toString() + ')()').replace('TURBULENCE_SOURCE', () => W.turbulence.toString());

  let blobUrl = null;
  W.makeWorker = function () {
    if (!blobUrl) blobUrl = URL.createObjectURL(new Blob([W.kernelSource], { type: 'text/javascript' }));
    return new Worker(blobUrl);
  };

  /* ---------------- run ---------------- */
  /** Starts a run. cb: { progress({frac, step, steps, cd, live}), done(result), error(msg) }. Returns { stop() }. */
  W.run = function (dom, opt, cb) {
    const T = W.TERRAIN[opt.terrain], { nx, ny, nz, h, H } = dom, UH = 0.07; // lattice speed at building height
    const crH = W.cr(H, T), profile = new Float32Array(nz), sigma = new Float32Array(nz);
    for (let k = 0; k < nz; k++) { const z = (k + 0.5) * h; profile[k] = UH * W.cr(z, T) / crH; sigma[k] = Math.min(0.35 * profile[k], UH * W.kr(T) / crH); }
    const through = nx / (UH * 1.05), spin = Math.round(1.3 * through), steps = spin + Math.round((opt.average || 3) * through);
    const every = 20, snap = Math.max(40, Math.round(steps / 45 / every) * every);
    const z1 = 0.5 * h, gcoef = Math.min(0.5, Math.pow(0.4 / Math.log((z1 + T.z0) / T.z0), 2));
    const nW = Math.max(1, Math.min(opt.workers || 1, Math.floor(nx / 8))), workers = [], ports = [];
    for (let i = 0; i < nW - 1; i++) ports.push(new MessageChannel());
    const cut = Array.from({ length: nW + 1 }, (_, i) => Math.round((i * nx) / nW));
    const qA = 0.5 * UH * UH * (dom.frontal / (h * h)); // lattice force that means Cd = 1
    const series = [], loads = new Map(), fields = [], snaps = new Map(); let finished = 0, dead = false;
    const layer = ny * nz, t0 = Date.now();
    let gpu = null, device = null; const kill = () => { dead = true; if (gpu) gpu.stop(); workers.forEach((w) => { try { w.terminate(); } catch (e) {} }); };
    const assemble = (list, n) => Array.from({ length: n }, (_, c) => { const a = new Float32Array(nx * layer); list.forEach((fl, i) => a.set(fl[c], cut[i] * layer)); return a; });
    const report = (st, F, live) => { const cd = F.map((v) => v / qA); series.push([st, cd[0], cd[1]]); cb.progress && cb.progress({ frac: st / steps, step: st, steps, averaging: st > spin, cd: cd[0], live, UH, elapsed: (Date.now() - t0) / 1000 }); };
    const tau0 = 0.5 + 3 * 2e-5, Cs = 0.14, bx = dom.base[0] / h, by = dom.base[1] / h, turb = opt.turbulence === false ? null : { sigma, L: Math.max(3, Math.min(W.Lt(H, T) / h, nz * 0.6)), Uc: UH };
    const onmsg = (m) => {
      if (dead) return;
      if (m.type === 'progress') {
        const e = loads.get(m.step) || { n: 0, F: [0, 0, 0] }; e.n++; m.load.forEach((v, i) => { e.F[i] += v / every; }); loads.set(m.step, e);
        if (m.bad) { kill(); cb.error('The flow solution became unstable. Try a finer mesh.'); return; }
        if (m.field) { const s = snaps.get(m.step) || []; s[m.id] = m.field; snaps.set(m.step, s); }
        if (e.n === nW) {
          loads.delete(m.step);
          const s = snaps.get(m.step); let live = null; if (s) { live = assemble(s, 4); snaps.delete(m.step); }
          report(m.step, e.F, live);
        }
      }
      if (m.type === 'done') { fields[m.id] = m; if (++finished === nW) { kill(); cb.done(post()); } }
    };
    if (opt.gpu) {
      gpu = W.gpuRun(dom, { profile, sigma, steps, spin, snap, gcoef, tau0, Cs, bx, by, turb, sponge: (x) => { const s = (x + 1 - 0.92 * nx) / (0.08 * nx); return s > 0 ? 0.25 * s * s : 0; } }, {
        progress: (st, F, live) => { if (!dead) report(st, F, live); }, error: (e) => { if (!dead) { kill(); cb.error(e); } },
        done: (fl, L, name) => { if (dead) return; device = name; dead = true; cb.done(post(fl, L)); }
      });
    } else for (let i = 0; i < nW; i++) {
      const w = (opt.makeWorker || W.makeWorker)(); workers.push(w);
      w.onmessage = (e) => onmsg(e.data); w.onerror = (e) => { if (!dead) { kill(); cb.error(e.message || 'Worker error'); } };
      const a = cut[i], n = cut[i + 1] - a, solid = new Uint8Array((n + 2) * layer);
      for (let x = 0; x < n + 2; x++) { const gx = a + x - 1; if (gx >= 0 && gx < nx) solid.set(dom.cells.subarray(gx * layer, (gx + 1) * layer), x * layer); }
      const left = i ? ports[i - 1].port2 : null, right = i < nW - 1 ? ports[i].port1 : null;
      w.postMessage({ type: 'init', id: i, nx: n, ny, nz, NX: nx, x0: a, solid, profile, first: i === 0, left, right, steps, spin, every, snap, gcoef,
        tau0, Cs, bx, by, turb }, [left, right].filter(Boolean));
    }
    function post(gf, gl) {
      const [u, v, w, p, uu] = gf || assemble(fields.map((m) => m.field), 5), n = nx * layer, q = 0.5 * UH * UH;
      // reference static pressure: undisturbed air upstream, above the building
      let pr = 0, np = 0; const xr = Math.round(0.45 * (dom.base[0] - dom.D / 2) / h);
      for (let y = 0; y < ny; y++) for (let z = Math.floor(nz * 0.75); z < nz; z++) { pr += p[(xr * ny + y) * nz + z]; np++; }
      pr /= np;
      const cp = p; for (let i = 0; i < n; i++) cp[i] = dom.cells[i] ? NaN : (p[i] - pr) / q;
      const speed = new Float32Array(n), sd = new Float32Array(n);
      for (let i = 0; i < n; i++) { const s = u[i] * u[i] + v[i] * v[i] + w[i] * w[i]; speed[i] = Math.sqrt(s) / UH; sd[i] = Math.sqrt(Math.max(0, uu[i] - s)) / UH; u[i] /= UH; v[i] /= UH; w[i] /= UH; }
      let uApproach = 0; { const k = Math.min(nz - 1, Math.floor(H / h)); for (let y = 0; y < ny; y++) uApproach += u[(xr * ny + y) * nz + k] / ny; }
      const L = new Float64Array(nz * 3 + 1); if (gl) L.set(gl); else fields.forEach((m) => m.load.forEach((x, i) => { L[i] += x; }));
      // coefficients: force / (q_H A), moment / (q_H A H); q_H uses the mean speed at roof height
      const layers = []; let F = [0, 0, 0], M = [0, 0];
      for (let k = 0; k < nz; k++) { const f3 = [0, 1, 2].map((d) => L[k * 3 + d] / qA), z = (k + 0.5) * h; layers.push([z, f3[0], f3[1]]); f3.forEach((x, d) => { F[d] += x; }); M[0] += f3[0] * z / H; M[1] += f3[1] * z / H; }
      const S = series.filter((s) => s[0] > spin), half = S.length >> 1, mean = (a) => a.reduce((x, s) => x + s[1], 0) / (a.length || 1);
      const m1 = mean(S.slice(0, half)), m2 = mean(S.slice(half)), mAll = mean(S), rms = Math.sqrt(S.reduce((x, s) => x + (s[1] - mAll) ** 2, 0) / (S.length || 1));
      // Maskell (1963) blockage correction: q_c/q = 1 + 5/2 · Cd · S/C. The base-pressure form keeps stagnation at 1.
      const qr = Math.min(1.35, 1 + 2.5 * Math.hypot(F[0], F[1]) * dom.blockage), z1c = (a) => a.map((x) => x / qr);
      for (let i = 0; i < n; i++) cp[i] = 1 - (1 - cp[i]) / qr;
      F = z1c(F); M = z1c(M); layers.forEach((l) => { l[1] /= qr; l[2] /= qr; }); series.forEach((x) => { x[1] /= qr; x[2] /= qr; });
      return { blockCorr: qr, u, v, w, cp, speed, sd, Cf: F, Cm: M, Ct: L[nz * 3] * h / (qA * H) / qr, layers, series, spin, steps, drift: Math.abs(m1 - m2) / (Math.abs(mAll) || 1), rmsCd: rms / qr, crH, uApproach, IvH: W.Iv(H, T), terrain: opt.terrain, dir: opt.dir, elapsed: (Date.now() - t0) / 1000,
        dtOverH: h * UH, profile: Array.from(profile, (x) => x / UH), workers: nW, device: device || `${nW} processor thread${nW > 1 ? 's' : ''}` };
    }
    return { stop() { kill(); }, steps };
  };

  /** Physical loads and speeds for a reference wind speed. Dimensionless results scale with v_b (sharp-edged bodies). */
  W.physical = function (res, dom, vb, rho) {
    const UH = vb * res.crH, qH = 0.5 * rho * UH * UH, A = dom.frontal, gust = 1 + 7 * res.IvH;
    return { UH, qH, qp: qH * gust, gust, A, Fx: res.Cf[0] * qH * A, Fy: res.Cf[1] * qH * A, Fz: res.Cf[2] * qH * A, Mx: res.Cm[0] * qH * A * dom.H, My: res.Cm[1] * qH * A * dom.H, Mt: res.Ct * qH * A * dom.H };
  };
})(window.DE = window.DE || {});
