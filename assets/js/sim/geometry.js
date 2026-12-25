/* ==========================================================================
   Paramorph — simulation geometry
   Mesh import (three.js JSON via THREE, OBJ, STL), voxeliser, mesh refinement.
   A model is a list of parts: { name, tris: Float32Array (9 per triangle),
   color, opacity, ground }. Units are metres, Z is up, +Y is north.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const G = DE.simGeometry = {};

  /* ---------------- import ---------------- */
  G.fromObject3D = function (root, THREE) {
    const parts = [], v = new THREE.Vector3();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const g = o.geometry, out = [];
      const put = (x, y, z) => { v.set(x, y, z).applyMatrix4(o.matrixWorld); out.push(v.x, v.y, v.z); };
      if (g.attributes && g.attributes.position) {
        const p = g.attributes.position.array, ix = g.attributes.index ? g.attributes.index.array : null;
        const n = ix ? ix.length : p.length / 3;
        for (let i = 0; i < n; i++) { const k = (ix ? ix[i] : i) * 3; put(p[k], p[k + 1], p[k + 2]); }
      } else if (g.faces) {
        g.faces.forEach((f) => [f.a, f.b, f.c].forEach((k) => { const q = g.vertices[k]; put(q.x, q.y, q.z); }));
      }
      if (!out.length) return;
      const m = o.material && (o.material.materials ? o.material.materials[0] : o.material);
      parts.push({ name: o.name || 'Part ' + (parts.length + 1), tris: new Float32Array(out), color: m && m.color ? m.color.getHex() : 0xdcdcd7, opacity: m && m.opacity != null ? m.opacity : 1, ground: !!(o.userData && o.userData.ground) });
    });
    return parts;
  };

  G.parseOBJ = function (text) {
    const V = [], parts = []; let cur = null, name = 'Object';
    const part = () => { if (!cur) { cur = { name, t: [] }; parts.push(cur); } return cur; };
    text.split(/\r?\n/).forEach((line) => {
      const s = line.trim().split(/\s+/);
      if (s[0] === 'v') V.push([+s[1], +s[2], +s[3]]);
      else if (s[0] === 'o' || s[0] === 'g') { name = s.slice(1).join(' ') || name; cur = parts.find((p) => p.name === name) || null; }
      else if (s[0] === 'f') {
        const ids = s.slice(1).map((x) => { const i = parseInt(x, 10); return i < 0 ? V.length + i : i - 1; });
        for (let i = 1; i + 1 < ids.length; i++) [ids[0], ids[i], ids[i + 1]].forEach((k) => { if (V[k]) part().t.push(...V[k]); });
      }
    });
    return finish(parts);
  };

  G.parseSTL = function (buf) {
    const dv = new DataView(buf), n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
    if (n && 84 + n * 50 === buf.byteLength) {
      const t = new Float32Array(n * 9);
      for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) t[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true);
      return finish([{ name: 'STL mesh', t }]);
    }
    const t = [], re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g, s = new TextDecoder().decode(buf); let m;
    while ((m = re.exec(s))) t.push(+m[1], +m[2], +m[3]);
    return finish([{ name: 'STL mesh', t }]);
  };
  const finish = (parts) => parts.filter((p) => p.t.length >= 9)
    .map((p) => ({ name: p.name, tris: Float32Array.from(p.t), color: 0xdcdcd7, opacity: 1, ground: /^(ground|terrain|site)$/i.test(p.name) }));

  /** Axis-aligned boxes: [cx, cy, z0, w, d, h] */
  G.boxPart = function (name, boxes, color = 0xdcdcd7) {
    const t = [];
    boxes.forEach(([cx, cy, z, w, d, h]) => {
      const v = [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]].map((q) => [cx + q[0] * w / 2, cy + q[1] * d / 2, z + q[2] * h]);
      [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].forEach((f) => [0, 1, 2, 0, 2, 3].forEach((k) => t.push(...v[f[k]])));
    });
    return { name, tris: Float32Array.from(t), color, opacity: 1, ground: false };
  };

  /* ---------------- measures ---------------- */
  G.merge = function (parts) {
    const n = parts.reduce((a, p) => a + p.tris.length, 0), out = new Float32Array(n);
    let k = 0; parts.forEach((p) => { out.set(p.tris, k); k += p.tris.length; });
    return out;
  };
  G.bounds = function (tris) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < tris.length; i++) { const a = i % 3, v = tris[i]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
    return { lo, hi, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
  };
  /** Rotate about Z (radians, counter-clockwise) and translate afterwards. */
  G.transform = function (tris, ang, t = [0, 0, 0]) {
    const c = Math.cos(ang), s = Math.sin(ang), o = new Float32Array(tris.length);
    for (let i = 0; i < tris.length; i += 3) {
      const x = tris[i], y = tris[i + 1];
      o[i] = x * c - y * s + t[0]; o[i + 1] = x * s + y * c + t[1]; o[i + 2] = tris[i + 2] + t[2];
    }
    return o;
  };
  /** Surface area, enclosed volume (divergence theorem) and whether every edge is shared. */
  G.measure = function (tris) {
    const b = G.bounds(tris), q = 1e-4 * Math.max(...b.size, 1e-6), edges = new Map();
    const key = (i) => Math.round(tris[i] / q) + ',' + Math.round(tris[i + 1] / q) + ',' + Math.round(tris[i + 2] / q);
    let area = 0, vol = 0;
    for (let i = 0; i < tris.length; i += 9) {
      const n = cross(tris, i), k = [key(i), key(i + 3), key(i + 6)];
      area += Math.hypot(n[0], n[1], n[2]) / 2;
      vol += ((tris[i] - b.lo[0]) * n[0] + (tris[i + 1] - b.lo[1]) * n[1] + (tris[i + 2] - b.lo[2]) * n[2]) / 6;
      for (let e = 0; e < 3; e++) {
        const p = k[e], r = k[(e + 1) % 3]; if (p === r) continue;
        const f = p < r, id = f ? p + '|' + r : r + '|' + p;
        edges.set(id, (edges.get(id) || 0) + 1);
      }
    }
    let open = 0; edges.forEach((c) => { if (c % 2) open++; });
    return { area, volume: Math.abs(vol), inverted: vol < 0, closed: open <= edges.size * 0.01 };
  };
  function cross(t, i) {
    const ax = t[i + 3] - t[i], ay = t[i + 4] - t[i + 1], az = t[i + 5] - t[i + 2], bx = t[i + 6] - t[i], by = t[i + 7] - t[i + 1], bz = t[i + 8] - t[i + 2];
    return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
  }

  /** Turn a closed mesh inside out if its normals point inwards (in place). */
  G.orient = function (tris) {
    const m = G.measure(tris); if (!m.closed || !m.inverted) return tris;
    for (let i = 0; i < tris.length; i += 9) for (let k = 0; k < 3; k++) { const v = tris[i + 3 + k]; tris[i + 3 + k] = tris[i + 6 + k]; tris[i + 6 + k] = v; }
    return tris;
  };

  /** Split triangles on their longest edge until edges <= maxEdge (or the budget is used). */
  G.refine = function (tris, maxEdge, budget = 60000) {
    let list = [];
    for (let i = 0; i < tris.length; i += 9) { const n = cross(tris, i); if (Math.hypot(...n) > 1e-10) list.push(Array.from(tris.subarray(i, i + 9))); }
    const len = (t, a, b) => Math.hypot(t[a] - t[b], t[a + 1] - t[b + 1], t[a + 2] - t[b + 2]);
    for (let pass = 0; pass < 24; pass++) {
      const out = []; let split = 0;
      for (let i = 0; i < list.length; i++) {
        const t = list[i], l = [len(t, 0, 3), len(t, 3, 6), len(t, 6, 0)];
        const m = l[0] >= l[1] && l[0] >= l[2] ? 0 : l[1] >= l[2] ? 1 : 2;
        if (l[m] <= maxEdge || out.length + (list.length - i) >= budget) { out.push(t); continue; }
        const a = m * 3, b = ((m + 1) % 3) * 3, c = ((m + 2) % 3) * 3;
        const M = [(t[a] + t[b]) / 2, (t[a + 1] + t[b + 1]) / 2, (t[a + 2] + t[b + 2]) / 2];
        const A = [t[a], t[a + 1], t[a + 2]], B = [t[b], t[b + 1], t[b + 2]], C = [t[c], t[c + 1], t[c + 2]];
        out.push([...A, ...M, ...C], [...M, ...B, ...C]); split++;
      }
      list = out; if (!split) break;
    }
    const r = new Float32Array(list.length * 9); list.forEach((t, i) => r.set(t, i * 9)); return r;
  };
  /** Per-triangle centroid, unit normal and area. */
  G.faces = function (tris) {
    const n = tris.length / 9, c = new Float32Array(n * 3), nn = new Float32Array(n * 3), a = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = i * 9, x = cross(tris, j), l = Math.hypot(x[0], x[1], x[2]) || 1;
      for (let k = 0; k < 3; k++) { c[i * 3 + k] = (tris[j + k] + tris[j + 3 + k] + tris[j + 6 + k]) / 3; nn[i * 3 + k] = x[k] / l; }
      a[i] = l / 2;
    }
    return { n, c, nn, a };
  };

  /* ---------------- voxeliser ----------------
     Every grid line through cell centres is intersected with every triangle.
     A crossing blocks the link between two cell centres. Flood-filling from the
     outside through unblocked links leaves the enclosed (solid) cells, so solid
     volumes keep their true size. Surfaces with air on both sides (thin roofs,
     fins, open meshes) become one-cell-thick sheets.
     Returns Uint8Array [x*ny*nz + y*nz + z]: 0 air, 1 solid, 2 sheet, and the
     list of cells touched by the surface. */
  G.voxelize = function (tris, g) {
    const { nx, ny, nz, h } = g, N = nx * ny * nz, dim = [nx, ny, nz], st = [ny * nz, nz, 1];
    const o = [g.ox + 1.3e-5 * h, g.oy + 2.1e-5 * h, g.oz + 0.7e-5 * h]; // tiny offset avoids exact edge hits
    const block = new Uint8Array(N), hitLink = [], hitCell = [];
    for (let i = 0; i < tris.length; i += 9) {
      for (let a = 0; a < 3; a++) {
        const u = (a + 1) % 3, w = (a + 2) % 3;
        const u0 = (tris[i + u] - o[u]) / h - 0.5, u1 = (tris[i + 3 + u] - o[u]) / h - 0.5, u2 = (tris[i + 6 + u] - o[u]) / h - 0.5;
        const w0 = (tris[i + w] - o[w]) / h - 0.5, w1 = (tris[i + 3 + w] - o[w]) / h - 0.5, w2 = (tris[i + 6 + w] - o[w]) / h - 0.5;
        const D = (u1 - u0) * (w2 - w0) - (u2 - u0) * (w1 - w0);
        if (Math.abs(D) < 1e-12) continue;
        const inward = D > 0 ? 0.05 : -0.05; // a face on a cell boundary belongs to the cell inside the body
        const a0 = (tris[i + a] - o[a]) / h, a1 = (tris[i + 3 + a] - o[a]) / h, a2 = (tris[i + 6 + a] - o[a]) / h;
        const uA = Math.max(0, Math.ceil(Math.min(u0, u1, u2))), uB = Math.min(dim[u] - 1, Math.floor(Math.max(u0, u1, u2)));
        const wA = Math.max(0, Math.ceil(Math.min(w0, w1, w2))), wB = Math.min(dim[w] - 1, Math.floor(Math.max(w0, w1, w2)));
        for (let p = uA; p <= uB; p++) for (let q = wA; q <= wB; q++) {
          const l1 = ((p - u0) * (w2 - w0) - (u2 - u0) * (q - w0)) / D, l2 = ((u1 - u0) * (q - w0) - (p - u0) * (w1 - w0)) / D;
          if (l1 < -1e-7 || l2 < -1e-7 || l1 + l2 > 1 + 1e-7) continue;
          const t = a0 + l1 * (a1 - a0) + l2 * (a2 - a0), k = Math.floor(t - 0.5), cell = Math.min(dim[a] - 1, Math.max(0, Math.floor(t - inward)));
          if (t < -0.01 || t > dim[a] + 0.01) continue;
          const base = p * st[u] + q * st[w];
          hitCell.push(base + cell * st[a]);
          if (k >= 0 && k < dim[a] - 1) { const id = base + k * st[a]; block[id] |= 1 << a; hitLink.push(id * 4 + a); } else hitLink.push(-1);
        }
      }
    }
    const out = new Uint8Array(N), stack = new Int32Array(N); let sp = 0;
    const push = (i) => { if (!out[i]) { out[i] = 1; stack[sp++] = i; } }; // 1 = reached (air) while flooding
    for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) if (x === 0 || y === 0 || x === nx - 1 || y === ny - 1 || z === nz - 1) push(x * st[0] + y * st[1] + z);
    while (sp) {
      const i = stack[--sp], z = i % nz, y = ((i / nz) | 0) % ny, x = (i / st[0]) | 0, b = block[i];
      if (x < nx - 1 && !(b & 1)) push(i + st[0]);
      if (y < ny - 1 && !(b & 2)) push(i + st[1]);
      if (z < nz - 1 && !(b & 4)) push(i + 1);
      if (x > 0 && !(block[i - st[0]] & 1)) push(i - st[0]);
      if (y > 0 && !(block[i - st[1]] & 2)) push(i - st[1]);
      if (z > 0 && !(block[i - 1] & 4)) push(i - 1);
    }
    for (let i = 0; i < N; i++) out[i] = out[i] ? 0 : 1;
    const sheets = [];
    for (let k = 0; k < hitCell.length; k++) {
      const l = hitLink[k];
      if (l < 0) { if (!out[hitCell[k]]) sheets.push(hitCell[k]); continue; }
      const id = l >> 2, a = l & 3;
      if (out[id] !== 1 && out[id + st[a]] !== 1) sheets.push(hitCell[k]);
    }
    sheets.forEach((i) => { if (!out[i]) out[i] = 2; });
    return { cells: out, touched: hitCell };
  };
})(window.DE = window.DE || {});
