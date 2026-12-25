/* ==========================================================================
   Paramorph — structural simulation
   Linear-elastic 3D finite elements on a voxel mesh:
   · 8-node bricks with Wilson–Taylor incompatible modes (no shear locking)
   · Thin parts keep the mass, membrane and bending stiffness of their real thickness t:
     with f = t / cell size, K = E·(f·K₀ + f³·K_b), K₀ constant strain, K_b linear strain
   · Cell layers line up with the storeys, so stacked floor slabs never fuse
   · Self-weight, live load, wind (LES result or EN 1991-1-4 pressures), static seismic
   · Conjugate gradients with block-SSOR preconditioning (Eisenstat form), in a worker
   · Vibration modes (K φ = ω² M φ) and linear buckling (K φ = −λ K_σ φ) by
     block-preconditioned conjugate gradients (LOBPCG)
   Small displacements only: no cracking, connections, yielding or P-Δ iteration.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const X = DE.structure = {};
  // E (Pa), Poisson ratio, density (kg/m³), characteristic strength (Pa), partial factor γM
  X.MATERIALS = {
    steel: { label: 'Steel S355', E: 210e9, nu: 0.3, rho: 7850, f: 355e6, gM: 1.0 },
    concrete: { label: 'Concrete C30/37', E: 33e9, nu: 0.2, rho: 2500, f: 30e6, gM: 1.5 },
    timber: { label: 'Glulam GL24h', E: 11.5e9, nu: 0.3, rho: 420, f: 24e6, gM: 1.25 },
    aluminium: { label: 'Aluminium 6061-T6', E: 70e9, nu: 0.33, rho: 2700, f: 240e6, gM: 1.1 },
    brick: { label: 'Brick masonry', E: 5e9, nu: 0.2, rho: 1900, f: 5e6, gM: 2.2 },
    none: { label: 'Not structural' }
  };

  /** parts: [{ tris, mat, t (m, 0 = solid), }]. Returns the voxel model for about `target` elements. */
  X.mesh = function (parts, target) {
    const G = DE.simGeometry, use = parts.filter((p) => X.MATERIALS[p.mat] && X.MATERIALS[p.mat].E);
    if (!use.length) throw new Error('Give at least one part a structural material.');
    const info = use.map((p) => ({ ...p, m: G.measure(p.tris) })), all = G.bounds(G.merge(use)), S = all.size;
    // storey height: median spacing of the upward-facing horizontal levels
    const lv = new Set(); let upArea = 0;
    info.forEach((p) => { const f = G.faces(p.tris); for (let i = 0; i < f.n; i++) { const z = f.nn[i * 3 + 2]; if (p.m.closed ? z > 0.7 : Math.abs(z) > 0.7) upArea += f.a[i]; if (z > 0.999) lv.add(Math.round(f.c[i * 3 + 2] * 100)); } });
    const L = [...lv].sort((a, b) => a - b), gaps = L.slice(1).map((v, i) => (v - L[i]) / 100).filter((g) => g > 1).sort((a, b) => a - b), storey = gaps.length >= 4 ? gaps[gaps.length >> 1] : 0;
    let h = Math.cbrt(Math.max(S[0] * S[1] * S[2], 1e-9) / target), out = null;
    for (let it = 0; it < 7; it++) {
      const next = build(h); const r = next.n / target; out = next;
      if (r > 0.75 && r < 1.2) break;
      const hh = h * Math.pow(Math.max(0.05, r), 1 / 2.4); if (S.reduce((a, s) => a * (s / hh + 2), 1) > 6e6) break; h = hh;
    }
    return out;
    function build(h) {
      // cells are stretched slightly so that the grid ends exactly on the model's outer faces
      const c = S.map((s) => Math.max(1, Math.round(s / h))), d = S.map((s, a) => Math.max(s / c[a], h * 0.2));
      if (storey && storey < 6 * h) { d[2] = storey / Math.max(2, Math.round(storey / h)); c[2] = Math.max(1, Math.ceil(S[2] / d[2] - 0.05)); }
      const nx = c[0] + 2, ny = c[1] + 2, nz = c[2] + 1, V = d[0] * d[1] * d[2];
      const g = { nx, ny, nz, h: 1, ox: 0, oy: 0, oz: 0 }, N = nx * ny * nz, org = [all.lo[0] - d[0], all.lo[1] - d[1], all.lo[2]];
      const stiff = new Float32Array(N), mass = new Float32Array(N), mat = new Int8Array(N).fill(-1), fill = new Float32Array(N), bend = new Float32Array(N); let thin = 0, tot = 0;
      info.forEach((p, pi) => {
        const v = G.voxelize(p.tris.map((x, i) => (x - org[i % 3]) / d[i % 3]), g), M = X.MATERIALS[p.mat], shell = p.t > 0 || !p.m.closed, vol = shell ? p.m.area * (p.t || 0.1) : p.m.volume, set = new Set();
        if (shell) v.touched.forEach((i) => set.add(i)); else for (let i = 0; i < N; i++) if (v.cells[i]) set.add(i);
        // surface cells that only meet along an edge would act as hinges: fill one shared neighbour
        const st = [ny * nz, nz, 1], has = (i) => set.has(i);
        [...set].forEach((i) => { for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) for (const s of [1, -1]) { const j = i + st[a] + s * st[b]; if (j >= 0 && j < N && has(j) && !has(i + st[a]) && !has(i + s * st[b])) set.add(i + (b === 2 || a === 2 ? (b === 2 ? s * st[b] : st[a]) : st[a])); } });
        const f = Math.min(1.25, vol / (set.size * V)); tot += set.size; if (f < 0.2) thin += set.size;
        set.forEach((i) => { if (i < 0 || i >= N) return; mass[i] += f * M.rho * V; const k = f * M.E; if (k > stiff[i]) { stiff[i] = k; mat[i] = pi; fill[i] = Math.min(1, f); bend[i] = Math.max(1e-3, Math.min(1, f * f)); } });
      });
      // keep only elements with a face-connected path to the ground layer
      const seen = new Uint8Array(N), q = []; let n = 0, lost = 0;
      for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) { const i = (x * ny + y) * nz; if (mat[i] >= 0) { seen[i] = 1; q.push(i); } }
      while (q.length) {
        const i = q.pop(), z = i % nz, y = ((i / nz) | 0) % ny, x = (i / (ny * nz)) | 0; n++;
        const go = (ok, j) => { if (ok && mat[j] >= 0 && !seen[j]) { seen[j] = 1; q.push(j); } };
        go(x > 0, i - ny * nz); go(x < nx - 1, i + ny * nz); go(y > 0, i - nz); go(y < ny - 1, i + nz); go(z > 0, i - 1); go(z < nz - 1, i + 1);
      }
      for (let i = 0; i < N; i++) if (mat[i] >= 0 && !seen[i]) { mat[i] = -1; stiff[i] = 0; mass[i] = 0; lost++; }
      return { nx, ny, nz, h: Math.cbrt(V), d, org, stiff, bend, mass, mat, fill, upArea, storey, n, lost, thin: tot ? thin / tot : 0, parts: use, size: S, base: all.lo };
    }
  };

  /** Nodal forces. L: { self, live (N/m²), seismic (g), dir [x,y], wind(z, side) → N/m² or null, layers: [[z, Fx, Fy]] in N } */
  X.loads = function (v, L) {
    const { nx, ny, nz, d: D } = v, top = D[0] * D[1], NN = (nx + 1) * (ny + 1) * (nz + 1), F = new Float64Array(NN * 3), id = (x, y, z) => (x * (ny + 1) + y) * (nz + 1) + z;
    const at = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz && v.mat[(x * ny + y) * nz + z] >= 0;
    const tot = { self: 0, live: 0, wind: [0, 0], seismic: 0, mass: 0 }, g = 9.80665;
    const put = (x, y, z, f) => { for (let c = 0; c < 8; c++) { const k = id(x + (c & 1), y + ((c >> 1) & 1), z + ((c >> 2) & 1)) * 3; F[k] += f[0] / 8; F[k + 1] += f[1] / 8; F[k + 2] += f[2] / 8; } };
    const col = new Map(); // exposed cells per height, for distributing layer forces
    const gustDir = L.dir || [1, 0];
    for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
      if (!at(x, y, z)) continue; const i = (x * ny + y) * nz + z, f = [0, 0, 0], W = v.mass[i] * g; tot.mass += v.mass[i];
      if (L.self) { f[2] -= W; tot.self += W; }
      if (L.seismic) { f[0] += gustDir[0] * L.seismic * W; f[1] += gustDir[1] * L.seismic * W; tot.seismic += L.seismic * W; }
      if (L.live && !at(x, y, z + 1)) { f[2] -= L.live * top; tot.live += L.live * top; }
      const zc = (z + 0.5) * D[2];
      if (L.wind) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { // pressure acts on outward-facing sides
        if (at(x + dx, y + dy, z)) continue; const c = dx * gustDir[0] + dy * gustDir[1];
        // sheltered faces inside courtyards or behind other parts are skipped
        let k = 1, blocked = false; while (x + dx * k >= 0 && x + dx * k < nx && y + dy * k >= 0 && y + dy * k < ny) { if (at(x + dx * k, y + dy * k, z)) { blocked = true; break; } k++; }
        if (blocked) continue; const p = L.wind(zc, c) * D[2] * (dx ? D[1] : D[0]); f[0] -= dx * p; f[1] -= dy * p; tot.wind[0] -= dx * p; tot.wind[1] -= dy * p;
      }
      if (L.layers && (!at(x + 1, y, z) || !at(x - 1, y, z) || !at(x, y + 1, z) || !at(x, y - 1, z))) { const a = col.get(z) || []; a.push([x, y, z]); col.set(z, a); }
      put(x, y, z, f);
    }
    if (tot.live && v.upArea > tot.live / L.live * 1.02) { // floors hidden inside a cell still carry their live load
      const k = v.upArea * L.live / tot.live - 1; for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) if (at(x, y, z) && !at(x, y, z + 1)) put(x, y, z, [0, 0, -L.live * top * k]); tot.live *= 1 + k;
    }
    if (L.layers) L.layers.forEach(([z, fx, fy]) => { // LES force per height, shared by the facade cells at that height
      let k = Math.floor((z - v.base[2]) / D[2]), a = null; for (let d = 0; d < nz && !a; d++) a = col.get(k - d) || col.get(k + d); if (!a) return;
      a.forEach((c) => put(...c, [fx / a.length, fy / a.length, 0])); tot.wind[0] += fx; tot.wind[1] += fy;
    });
    return { F, tot };
  };

  /** Nodal mass (kg) for vibration: self-weight plus a share of the live load (N/m²), EN 1998-1 §3.2.4. */
  X.nodalMass = function (v, live) { const F = X.loads(v, { self: true, live }).F, M = new Float64Array(F.length / 3); for (let i = 0; i < M.length; i++) M[i] = -F[i * 3 + 2] / 9.80665; return M; };

  function kernel() {
    // element stiffness for E = 1 and cell size d, with stress recovery at the 8 corners
    function brick(nu, d) {
      const c = 1 / ((1 + nu) * (1 - 2 * nu)), D = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i < 3 && j < 3 ? (i === j ? 1 - nu : nu) * c : i === j ? (0.5 - nu) * c : 0)));
      const gp = 0.5 / Math.sqrt(3), K = zero(24, 24), Ka = zero(24, 9), Kq = zero(9, 9), Bs = [];
      const vol = d[0] * d[1] * d[2] / 8, strain = (N) => { const B = zero(6, N.length * 3); N.forEach((q, i) => { const a = q[0] / d[0], b = q[1] / d[1], c = q[2] / d[2]; B[0][i * 3] = a; B[1][i * 3 + 1] = b; B[2][i * 3 + 2] = c; B[3][i * 3] = b; B[3][i * 3 + 1] = a; B[4][i * 3 + 1] = c; B[4][i * 3 + 2] = b; B[5][i * 3] = c; B[5][i * 3 + 2] = a; }); return B; };
      for (let q = 0; q < 16; q++) {
        const e = q < 8 ? gp : 0.5, p = [q & 1 ? e : -e, q & 2 ? e : -e, q & 4 ? e : -e], N = [];
        for (let k = 0; k < 8; k++) { const s = [k & 1 ? 1 : -1, k & 2 ? 1 : -1, k & 4 ? 1 : -1], e = s.map((v, i) => 0.5 + v * p[i]); N.push([s[0] * e[1] * e[2], e[0] * s[1] * e[2], e[0] * e[1] * s[2]]); }
        const B = strain(N), A = strain([[-8 * p[0], 0, 0], [0, -8 * p[1], 0], [0, 0, -8 * p[2]]]); // modes 1−(2x)²
        if (q > 7) { Bs.push([B, A]); continue; }
        const DB = mul(D, B), DA = mul(D, A); addT(K, B, DB, vol); addT(Ka, B, DA, vol); addT(Kq, A, DA, vol);
      }
      const inv = inverse(Kq), R = mul(inv, tr(Ka)), KK = mul(Ka, R); for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) K[i][j] -= KK[i][j];
      const B0 = strain(Array.from({ length: 8 }, (_, k) => [k & 1 ? 0.25 : -0.25, k & 2 ? 0.25 : -0.25, k & 4 ? 0.25 : -0.25])), K0 = zero(24, 24); addT(K0, B0, mul(D, B0), vol * 8);
      const S = Bs.map(([B, A]) => { const AR = mul(A, R); return mul(D, B.map((r, i) => r.map((v, j) => v - AR[i][j]))); });
      return { S0: Float64Array.from(mul(D, B0).flat()), K0: Float64Array.from(K0.flat()), Kb: Float64Array.from(K.flat().map((v, i) => v - K0[(i / 24) | 0][i % 24])), S: S.map((m) => Float64Array.from(m.flat())) };
    }
    const zero = (r, c) => Array.from({ length: r }, () => new Array(c).fill(0));
    const tr = (A) => A[0].map((_, j) => A.map((r) => r[j]));
    const mul = (A, B) => A.map((r) => B[0].map((_, j) => { let s = 0; for (let k = 0; k < B.length; k++) s += r[k] * B[k][j]; return s; }));
    const addT = (K, A, B, w) => { for (let i = 0; i < K.length; i++) for (let j = 0; j < K[0].length; j++) { let s = 0; for (let k = 0; k < A.length; k++) s += A[k][i] * B[k][j]; K[i][j] += s * w; } };
    function inverse(M) { const n = M.length, A = M.map((r, i) => [...r, ...r.map((_, j) => (i === j ? 1 : 0))]); for (let i = 0; i < n; i++) { let p = i; for (let k = i; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k; [A[i], A[p]] = [A[p], A[i]]; const d = A[i][i]; A[i] = A[i].map((v) => v / d); for (let k = 0; k < n; k++) if (k !== i) { const f = A[k][i]; if (f) A[k] = A[k].map((v, j) => v - f * A[i][j]); } } return A.map((r) => r.slice(n)); }

    self.onmessage = (e) => {
      const m = e.data, { nx, ny, nz, mat, stiff, mats } = m, el = [], map = new Int32Array((nx + 1) * (ny + 1) * (nz + 1)).fill(-1), nodes = [];
      const SY = nz + 1, SX = (ny + 1) * SY, off = Array.from({ length: 8 }, (_, c) => (c & 1) * SX + ((c >> 1) & 1) * SY + ((c >> 2) & 1));
      const corner = (i) => { const z = i % nz, y = ((i / nz) | 0) % ny, x = (i / (ny * nz)) | 0; return x * SX + y * SY + z; };
      for (let i = 0; i < mat.length; i++) if (mat[i] >= 0) { el.push(i); const k = corner(i); for (let c = 0; c < 8; c++) map[k + off[c]] = 0; }
      for (let k = 0; k < map.length; k++) if (map[k] === 0) { map[k] = nodes.length; nodes.push(k); }
      const nn = nodes.length, n = nn * 3, E = el.length, con = new Int32Array(E * 8), sc = new Float64Array(E), kind = new Uint8Array(E), B = mats.map((q) => brick(q.nu, m.d)), be = new Float64Array(E), Ke = new Float64Array(576);
      const elK = (j) => { const q = B[kind[j]], w = be[j]; for (let i = 0; i < 576; i++) Ke[i] = q.K0[i] + w * q.Kb[i]; return Ke; };
      el.forEach((i, j) => { const k = corner(i); for (let c = 0; c < 8; c++) con[j * 8 + c] = map[k + off[c]]; sc[j] = stiff[i]; kind[j] = mat[i]; be[j] = m.bend[i]; });
      const fixed = new Uint8Array(nn), fix = new Uint8Array(n), b = new Float64Array(n);
      nodes.forEach((k, i) => { if (k % SY === 0) { fixed[i] = 1; fix[i * 3] = fix[i * 3 + 1] = fix[i * 3 + 2] = 1; } for (let d = 0; d < 3; d++) b[i * 3 + d] = m.F[k * 3 + d]; });
      const ue = new Float64Array(24), gather = (x, j) => { for (let c = 0; c < 8; c++) { const p = con[j * 8 + c] * 3; ue[c * 3] = x[p]; ue[c * 3 + 1] = x[p + 1]; ue[c * 3 + 2] = x[p + 2]; } };
      const apply = (x, y) => { // element-by-element product, used for the final residual and the reactions
        y.fill(0);
        for (let j = 0; j < E; j++) { gather(x, j); const K = elK(j), s = sc[j]; for (let r = 0; r < 24; r++) { let v = 0; for (let c = 0; c < 24; c++) v += K[r * 24 + c] * ue[c]; y[con[j * 8 + ((r / 3) | 0)] * 3 + (r % 3)] += s * v; } }
      };
      /* A = D + L + Lᵀ in 3×3 blocks. Nodes are in lexicographic order, so each has at most 13 lower neighbours.
         Scaling with the Cholesky factor of every diagonal block turns D into I. */
      const col = new Int32Array(nn * 13).fill(-1), V = new Float64Array(nn * 117), Dg = new Float64Array(nn * 9);
      const slotOf = new Map(); { let s = 0; for (let x = -1; x <= 0; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) { const d = x * SX + y * SY + z; if (x < 0 || y < 0 || (y === 0 && z < 0)) slotOf.set(d, s++); } }
      const slots = Array.from({ length: 64 }, (_, q) => { const d = off[q & 7] - off[q >> 3]; return d === 0 ? 99 : slotOf.has(d) ? slotOf.get(d) : -1; });
      for (let j = 0; j < E; j++) {
        const K = elK(j), s = sc[j];
        for (let a = 0; a < 8; a++) { const i = con[j * 8 + a]; if (fixed[i]) continue;
          for (let c = 0; c < 8; c++) { const t = slots[a * 8 + c], k = con[j * 8 + c]; if (t < 0 || fixed[k]) continue;
            const T = t === 99 ? Dg : V, o = t === 99 ? i * 9 : (i * 13 + t) * 9; if (t !== 99) col[i * 13 + t] = k;
            for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) T[o + r * 3 + q] += s * K[(a * 3 + r) * 24 + c * 3 + q]; } }
      }
      const Ci = new Float64Array(nn * 9); // inverse of the lower Cholesky factor
      for (let i = 0; i < nn; i++) { if (fixed[i]) continue; const o = i * 9, a = Math.sqrt(Dg[o]), l1 = Dg[o + 3] / a, l2 = Dg[o + 6] / a, c = Math.sqrt(Dg[o + 4] - l1 * l1), l3 = (Dg[o + 7] - l2 * l1) / c, d = Math.sqrt(Dg[o + 8] - l2 * l2 - l3 * l3);
        Ci[o] = 1 / a; Ci[o + 4] = 1 / c; Ci[o + 8] = 1 / d; Ci[o + 3] = -l1 / (a * c); Ci[o + 7] = -l3 / (c * d); Ci[o + 6] = (l1 * l3 - l2 * c) / (a * c * d); }
      const tmp = new Float64Array(9);
      for (let i = 0; i < nn; i++) for (let t = 0; t < 13; t++) { const k = col[i * 13 + t]; if (k < 0) continue; const o = (i * 13 + t) * 9, P = i * 9, Q = k * 9;
        for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) { let v = 0; for (let a = 0; a <= r; a++) v += Ci[P + r * 3 + a] * V[o + a * 3 + q]; tmp[r * 3 + q] = v; }
        for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) { let v = 0; for (let a = 0; a <= q; a++) v += tmp[r * 3 + a] * Ci[Q + q * 3 + a]; V[o + r * 3 + q] = v; } }
      const w = 1.4, wi = w, k2 = 1 - 2 / w;
      const fwd = (x) => { for (let i = 0; i < nn; i++) { const p = i * 3; let a = x[p], b = x[p + 1], c = x[p + 2]; for (let t = i * 13, e = t + 13; t < e; t++) { const k = col[t]; if (k < 0) continue; const o = t * 9, q = k * 3, u = x[q], v = x[q + 1], z = x[q + 2]; a -= V[o] * u + V[o + 1] * v + V[o + 2] * z; b -= V[o + 3] * u + V[o + 4] * v + V[o + 5] * z; c -= V[o + 6] * u + V[o + 7] * v + V[o + 8] * z; } x[p] = a * wi; x[p + 1] = b * wi; x[p + 2] = c * wi; } };
      const bwd = (x) => { for (let i = nn - 1; i >= 0; i--) { const p = i * 3, a = x[p] *= wi, b = x[p + 1] *= wi, c = x[p + 2] *= wi; for (let t = i * 13, e = t + 13; t < e; t++) { const k = col[t]; if (k < 0) continue; const o = t * 9, q = k * 3; x[q] -= V[o] * a + V[o + 3] * b + V[o + 6] * c; x[q + 1] -= V[o + 1] * a + V[o + 4] * b + V[o + 7] * c; x[q + 2] -= V[o + 2] * a + V[o + 5] * b + V[o + 8] * c; } } };
      // CG on W⁻¹ A W⁻ᵀ with W = I/ω + L; each step costs one forward and one backward sweep
      const x = new Float64Array(n), r = new Float64Array(n), p = new Float64Array(n), t1 = new Float64Array(n), q = new Float64Array(n), u = new Float64Array(n);
      for (let i = 0; i < nn; i++) { if (fixed[i]) continue; const o = i * 9, k = i * 3; r[k] = Ci[o] * b[k]; r[k + 1] = Ci[o + 3] * b[k] + Ci[o + 4] * b[k + 1]; r[k + 2] = Ci[o + 6] * b[k] + Ci[o + 7] * b[k + 1] + Ci[o + 8] * b[k + 2]; }
      fwd(r); let rr = 0; for (let i = 0; i < n; i++) { p[i] = r[i]; rr += r[i] * r[i]; }
      const r0 = rr, tol = m.tol || 1e-6; let it = 0, res = rr ? 1 : 0, t = Date.now();
      while (rr > 0 && it < 15000) {
        t1.set(p); bwd(t1); for (let i = 0; i < n; i++) q[i] = p[i] + k2 * t1[i]; fwd(q); let pq = 0; for (let i = 0; i < n; i++) { q[i] += t1[i]; pq += p[i] * q[i]; }
        const a = rr / pq; let r2 = 0; for (let i = 0; i < n; i++) { x[i] += a * p[i]; const v = r[i] -= a * q[i]; r2 += v * v; }
        const be = r2 / rr; rr = r2; for (let i = 0; i < n; i++) p[i] = r[i] + be * p[i];
        it++; res = Math.sqrt(rr / r0); if (res < tol) break;
        if (Date.now() - t > 300) { t = Date.now(); self.postMessage({ type: 'progress', it, res, tol }); }
      }
      const unscale = (x, u) => { for (let i = 0; i < nn; i++) { if (fixed[i]) continue; const o = i * 9, k = i * 3; u[k] = Ci[o] * x[k] + Ci[o + 3] * x[k + 1] + Ci[o + 6] * x[k + 2]; u[k + 1] = Ci[o + 4] * x[k + 1] + Ci[o + 7] * x[k + 2]; u[k + 2] = Ci[o + 8] * x[k + 2]; } };
      bwd(x); unscale(x, u);
      apply(u, q); { let a = 0, c = 0; for (let i = 0; i < n; i++) if (!fix[i]) { a += (b[i] - q[i]) ** 2; c += b[i] ** 2; } res = c ? Math.sqrt(a / c) : 0; } // true residual
      // reactions, stresses (material stress: true E at the 8 corners, worst value kept)
      const R = [0, 0, 0]; for (let i = 0; i < n; i++) if (fix[i]) R[i % 3] += q[i] - b[i];
      const vm = new Float32Array(E); let energy = 0; for (let i = 0; i < n; i++) energy += 0.5 * u[i] * b[i];
      for (let j = 0; j < E; j++) {
        gather(u, j); let w = 0; const Em = mats[kind[j]].E;
        const S0 = B[kind[j]].S0, fl = Math.sqrt(be[j]); // outer fibre sits at t/2, not at the cell face
        for (const S of B[kind[j]].S) { const s = [0, 0, 0, 0, 0, 0]; for (let a = 0; a < 6; a++) { let v = 0; for (let c = 0; c < 24; c++) v += (S0[a * 24 + c] * (1 - fl) + S[a * 24 + c] * fl) * ue[c]; s[a] = v * Em; } w = Math.max(w, 0.5 * ((s[0] - s[1]) ** 2 + (s[1] - s[2]) ** 2 + (s[2] - s[0]) ** 2) + 3 * (s[3] ** 2 + s[4] ** 2 + s[5] ** 2)); }
        vm[j] = Math.sqrt(w);
      }
      /* ---------- vibration and buckling ----------
         Both are N x = μ A x with the largest μ wanted: N = M gives μ = 1/ω², N = −K_σ gives μ = 1/λ. */
      const scale = (b, r) => { for (let i = 0; i < nn; i++) { const o = i * 9, k = i * 3; if (fixed[i]) { r[k] = r[k + 1] = r[k + 2] = 0; continue; } const b0 = b[k], b1 = b[k + 1], b2 = b[k + 2]; r[k] = Ci[o] * b0; r[k + 1] = Ci[o + 3] * b0 + Ci[o + 4] * b1; r[k + 2] = Ci[o + 6] * b0 + Ci[o + 7] * b1 + Ci[o + 8] * b2; } };
      const Ax = (x, y) => { y.set(x); for (let i = 0; i < nn; i++) { const p = i * 3, a = x[p], b = x[p + 1], c = x[p + 2]; let s0 = 0, s1 = 0, s2 = 0; for (let t = i * 13, e = t + 13; t < e; t++) { const k = col[t]; if (k < 0) continue; const o = t * 9, q = k * 3, u = x[q], v = x[q + 1], z = x[q + 2]; s0 += V[o] * u + V[o + 1] * v + V[o + 2] * z; s1 += V[o + 3] * u + V[o + 4] * v + V[o + 5] * z; s2 += V[o + 6] * u + V[o + 7] * v + V[o + 8] * z; y[q] += V[o] * a + V[o + 3] * b + V[o + 6] * c; y[q + 1] += V[o + 1] * a + V[o + 4] * b + V[o + 7] * c; y[q + 2] += V[o + 2] * a + V[o + 5] * b + V[o + 8] * c; } y[p] += s0; y[p + 1] += s1; y[p + 2] += s2; } };
      const jacobi = (M) => { // symmetric eigenproblem, small dense
        const n = M.length, A = M.map((r) => r.slice()), Q = M.map((_, i) => M.map((_, j) => (i === j ? 1 : 0)));
        for (let s = 0; s < 40; s++) { let off = 0, dg = 0; for (let i = 0; i < n; i++) { dg += A[i][i] ** 2; for (let j = 0; j < i; j++) off += A[i][j] ** 2; } if (off <= 1e-26 * dg) break;
          for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { if (Math.abs(A[i][j]) < 1e-300) continue; const th = (A[j][j] - A[i][i]) / (2 * A[i][j]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
            for (let k = 0; k < n; k++) { const a = A[k][i], b = A[k][j]; A[k][i] = c * a - s * b; A[k][j] = s * a + c * b; } for (let k = 0; k < n; k++) { const a = A[i][k], b = A[j][k]; A[i][k] = c * a - s * b; A[j][k] = s * a + c * b; const q0 = Q[k][i], q1 = Q[k][j]; Q[k][i] = c * q0 - s * q1; Q[k][j] = s * q0 + c * q1; } } }
        return { w: A.map((r, i) => r[i]), Q };
      };
      const dot = (a, b) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
      const lobpcg = (N, X, want, stage) => {
        const m = X.length, vec = () => new Float64Array(n), mk = (x) => { const a = vec(), c = vec(); Ax(x, a); N(x, c); return [x, a, c]; };
        let S = X.map(mk), P = [], mu = [], it = 0, err = 1; const maxIt = 900;
        const ritz = (B) => {
          const k = B.length, d = B.map((v) => 1 / Math.sqrt(Math.max(1e-300, dot(v[0], v[1])))), GA = B.map(() => new Array(k)), GN = B.map(() => new Array(k));
          for (let i = 0; i < k; i++) for (let j = 0; j <= i; j++) { GA[i][j] = GA[j][i] = dot(B[i][0], B[j][1]) * d[i] * d[j]; GN[i][j] = GN[j][i] = dot(B[i][0], B[j][2]) * d[i] * d[j]; }
          const e = jacobi(GA), keep = e.w.map((w, i) => i).filter((i) => e.w[i] > 1e-8), T = keep.map((i) => e.Q.map((r) => r[i] / Math.sqrt(e.w[i]))); // drop dependent directions
          const H = T.map((a) => { const t = GN.map((r) => r.reduce((s, v, j) => s + v * a[j], 0)); return T.map((b) => b.reduce((s, v, j) => s + v * t[j], 0)); });
          const f = jacobi(H.map((r, i) => r.map((v, j) => (v + H[j][i]) / 2))), ord = f.w.map((_, i) => i).sort((a, b) => f.w[b] - f.w[a]).slice(0, m);
          return { mu: ord.map((i) => f.w[i]), C: ord.map((i) => B.map((_, r) => d[r] * T.reduce((s, t, q) => s + t[r] * f.Q[q][i], 0))) };
        };
        const comb = (B, c, from) => { const o = [vec(), vec(), vec()]; for (let r = from; r < B.length; r++) { const k = c[r]; for (let a = 0; a < 3; a++) { const O = o[a], I = B[r][a]; for (let i = 0; i < n; i++) O[i] += k * I[i]; } } return o; };
        let z = ritz(S); { const B = S; S = z.C.map((c) => comb(B, c, 0)); mu = z.mu; }
        for (; it < maxIt; it++) {
          const R = []; err = 0;
          for (let j = 0; j < S.length; j++) { const r = vec(), [x, a, c] = S[j]; for (let i = 0; i < n; i++) r[i] = c[i] - mu[j] * a[i]; const r0 = r.slice(); fwd(r); bwd(r); if (j < want) err = Math.max(err, Math.sqrt(Math.abs(dot(r0, r))) / Math.abs(mu[j] || 1e-300)); R.push(mk(r)); }
          if (err < 6e-3 && it > 3) break;
          const B = [...S, ...R, ...P]; z = ritz(B); P = z.C.map((c) => comb(B, c, S.length)); const m0 = S.length; S = z.C.map((c, j) => { const o = comb(B.slice(0, m0), c, 0); for (let a = 0; a < 3; a++) for (let i = 0; i < n; i++) o[a][i] += P[j][a][i]; return o; }); mu = z.mu;
          if (Date.now() - t > 400) { t = Date.now(); self.postMessage({ type: 'progress', stage, it, err }); }
        }
        return { mu, X: S.map((s) => s[0]), err, it };
      };
      const grid = (x) => { const u = new Float64Array(n); unscale(x, u); const G = new Float32Array((nx + 1) * (ny + 1) * (nz + 1) * 3); let mx = 0; for (let i = 0; i < nn; i++) mx = Math.max(mx, Math.hypot(u[i * 3], u[i * 3 + 1], u[i * 3 + 2])); nodes.forEach((k, i) => { for (let d = 0; d < 3; d++) G[k * 3 + d] = u[i * 3 + d] / (mx || 1); }); return { G, u }; };
      let modes = null, buckling = null; const p1 = new Float64Array(n), p2 = new Float64Array(n); let start = null;
      if (m.M) {
        const mass = new Float64Array(nn); let total = 0; nodes.forEach((k, i) => { if (!fixed[i]) { mass[i] = m.M[k]; total += mass[i]; } });
        const N = (x, y) => { p1.fill(0); unscale(x, p1); for (let i = 0; i < nn; i++) for (let d = 0; d < 3; d++) p1[i * 3 + d] *= mass[i]; scale(p1, y); };
        let sd = 7; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647 - 0.5, X0 = Array.from({ length: 5 }, () => new Float64Array(n));
        nodes.forEach((k, i) => { if (fixed[i]) return; const z = (k % SY) / nz, y = ((k / SY) | 0) % (ny + 1) - ny / 2, x = ((k / SX) | 0) - nx / 2, w = mass[i] * z * (1 + z), q = i * 3; X0[0][q] = w; X0[1][q + 1] = w; X0[2][q] = -w * y; X0[2][q + 1] = w * x; X0[3][q + 2] = mass[i]; for (let d = 0; d < 3; d++) X0[4][q + d] = mass[i] * rnd(); });
        X0.forEach((v) => { scale(v, p2); fwd(p2); bwd(p2); v.set(p2); });
        const e = lobpcg(N, X0, 3, 'modes');
        modes = e.mu.slice(0, 3).map((mu, j) => { const { G, u } = grid(e.X[j]); const s = [0, 0, 0]; let mm = 0; for (let i = 0; i < nn; i++) for (let d = 0; d < 3; d++) { s[d] += mass[i] * u[i * 3 + d]; mm += mass[i] * u[i * 3 + d] ** 2; } return { f: 1 / (2 * Math.PI * Math.sqrt(mu)), U: G, part: s.map((v) => v * v / mm / total) }; });
        modes.err = e.err; start = e.X;
      }
      if (m.buckling) {
        // geometric stiffness: ∫ ∇Na·σ·∇Nb with the membrane stress resultant of every cell
        const gp = 0.5 / Math.sqrt(3), T = Array.from({ length: 6 }, () => new Float64Array(64)), dd = m.d, w8 = dd[0] * dd[1] * dd[2] / 8, pr = [[0, 0], [1, 1], [2, 2], [0, 1], [1, 2], [0, 2]];
        for (let q = 0; q < 8; q++) { const g = []; for (let k = 0; k < 8; k++) { const s = [k & 1 ? 1 : -1, k & 2 ? 1 : -1, k & 4 ? 1 : -1], e = s.map((v, i) => 0.5 + v * (q & (1 << i) ? gp : -gp)); g.push([s[0] * e[1] * e[2] / dd[0], e[0] * s[1] * e[2] / dd[1], e[0] * e[1] * s[2] / dd[2]]); }
          pr.forEach(([a, b], c) => { for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) T[c][i * 8 + j] += w8 * (a === b ? g[i][a] * g[j][a] : g[i][a] * g[j][b] + g[i][b] * g[j][a]); }); }
        const sg = new Float64Array(E * 6); for (let j = 0; j < E; j++) { gather(u, j); const S0 = B[kind[j]].S0; for (let a = 0; a < 6; a++) { let v = 0; for (let c = 0; c < 24; c++) v += S0[a * 24 + c] * ue[c]; sg[j * 6 + a] = v * sc[j]; } }
        const kg = new Float64Array(64), N = (x, y) => {
          p1.fill(0); unscale(x, p1); p2.fill(0);
          for (let j = 0; j < E; j++) { const s = j * 6; for (let i = 0; i < 64; i++) kg[i] = sg[s] * T[0][i] + sg[s + 1] * T[1][i] + sg[s + 2] * T[2][i] + sg[s + 3] * T[3][i] + sg[s + 4] * T[4][i] + sg[s + 5] * T[5][i];
            gather(p1, j); for (let a = 0; a < 8; a++) { const q = con[j * 8 + a] * 3; for (let c = 0; c < 8; c++) { const v = kg[a * 8 + c]; p2[q] -= v * ue[c * 3]; p2[q + 1] -= v * ue[c * 3 + 1]; p2[q + 2] -= v * ue[c * 3 + 2]; } } }
          scale(p2, y);
        };
        let sd = 11; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647 - 0.5, X0 = [...(start || []).slice(0, 3).map((v) => v.slice())]; while (X0.length < 5) { const v = new Float64Array(n); for (let i = 0; i < n; i++) if (!fix[i]) v[i] = rnd(); fwd(v); bwd(v); X0.push(v); }
        const e = lobpcg(N, X0, 1, 'buckling'); buckling = { factor: e.mu[0] > 0 ? 1 / e.mu[0] : Infinity, U: grid(e.X[0]).G, err: e.err };
      }
      const U = new Float32Array((nx + 1) * (ny + 1) * (nz + 1) * 3); nodes.forEach((k, i) => { for (let d = 0; d < 3; d++) U[k * 3 + d] = u[i * 3 + d]; });
      self.postMessage({ type: 'done', it, res, U, vm, el: Int32Array.from(el), R, energy, modes, buckling, dof: n, ok: res < 1e-3 }, [U.buffer, vm.buffer]);
    };
  }
  X.kernelSource = '(' + kernel.toString() + ')()';

  X.run = function (v, F, opt, cb) {
    const url = opt.makeWorker ? null : URL.createObjectURL(new Blob([X.kernelSource], { type: 'text/javascript' })), w = opt.makeWorker ? opt.makeWorker() : new Worker(url);
    const end = () => { w.terminate(); if (url) URL.revokeObjectURL(url); };
    w.onerror = (e) => { end(); cb.error(e.message || 'Worker error'); };
    w.onmessage = (e) => { const m = e.data; if (m.type === 'progress') cb.progress && cb.progress(m); else { end(); cb.done(m); } };
    w.postMessage({ nx: v.nx, ny: v.ny, nz: v.nz, d: v.d, M: opt.M || null, buckling: !!opt.buckling, mat: v.mat, bend: v.bend, stiff: v.stiff, F, tol: opt.tol, mats: v.parts.map((p) => { const M = X.MATERIALS[p.mat]; return { E: M.E, nu: M.nu }; }) });
    return { stop: end };
  };
})(window.DE = window.DE || {});
