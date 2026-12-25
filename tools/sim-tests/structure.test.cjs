// node tools/sim-tests/structure.test.cjs   Finite elements against closed-form beam theory, then a sample tower.
const { load, makeWorker, sample } = require('./harness.cjs'); const DE = load('geometry', 'structure'); const X = DE.structure, G = DE.simGeometry;
const go = (v, F, o = {}) => new Promise((ok, no) => X.run(v, F, { ...o, makeWorker: makeWorker(X.kernelSource), tol: 1e-6 }, { done: ok, error: no }));
const M = X.MATERIALS;
(async () => {
  for (const [w, H, target, name] of [[2, 20, 4000, 'solid column, 4 cells wide'], [0.5, 20, 40, 'one cell wide'], [2, 6, 6000, 'stocky wall']]) {
    const v = X.mesh([{ tris: G.boxPart('c', [[0, 0, 0, w, w, H]]).tris, mat: 'concrete', t: 0 }], target), A = w * w, I = w ** 4 / 12, E = M.concrete.E, Gm = E / 2.4;
    const top = (r, d) => { let m = 0; for (let i = 0; i < r.U.length; i += 3) m = Math.max(m, Math.abs(r.U[i + d])); return m; };
    const L = X.loads(v, { seismic: 0.1, dir: [1, 0] }), q = L.tot.seismic / H, r = await go(v, L.F), exact = q * H ** 4 / (8 * E * I) + q * H * H / (2 * Gm * A * 5 / 6);
    const S = X.loads(v, { self: true }), s = await go(v, S.F), ax = M.concrete.rho * 9.80665 * H * H / (2 * E);
    console.log(`${name}: ${v.n} el, h ${v.h.toFixed(3)}, mass ${(L.tot.mass / (A * H * 2500)).toFixed(4)}; lateral ${(top(r, 0) * 1e3).toFixed(4)} mm vs ${(exact * 1e3).toFixed(4)} (${((top(r, 0) / exact - 1) * 100).toFixed(1)} %), shortening ${((top(s, 2) / ax - 1) * 100).toFixed(1)} %, reaction ${(-s.R[2] / -S.tot.self).toFixed(5)}, ${r.it} it, max vM ${(Math.max(...r.vm) / 1e6).toFixed(3)} MPa vs ${(q * H * H / 2 * (w / 2) / I / 1e6).toFixed(3)}`);
  }
  { // thin wall, 0.2 m, cells about 0.5 m: out-of-plane bending between beam and plate theory
    const v = X.mesh([{ tris: G.boxPart('w', [[0, 0, 0, 0.2, 5, 5], [2.4, 0, 0, 0.2, 5, 5]]).tris, mat: 'concrete', t: 0 }], 200), L = X.loads(v, { seismic: 0.1, dir: [1, 0] }), r = await go(v, L.F), E = M.concrete.E;
    const q = L.tot.seismic / 2 / 5, w = q * 5 ** 4 / (8 * E * 5 * 0.2 ** 3 / 12); let m = 0; for (let i = 0; i < r.U.length; i += 3) m = Math.max(m, Math.abs(r.U[i]));
    console.log(`thin walls, t/h ${(0.2 / v.d[0]).toFixed(2)}, ${v.n} el: ${(m * 1e3).toFixed(3)} mm vs ${(w * 1e3).toFixed(3)} beam, ${(w * 0.96e3).toFixed(3)} plate; stress ${(Math.max(...r.vm) / 1e6).toFixed(3)} vs ${(q * 12.5 * 6 / (5 * 0.04) / 1e6).toFixed(3)} MPa, live area ${v.upArea.toFixed(2)}`);
  }
  { // free-standing column: first bending frequency, buckling under its own weight and a plate strip
    for (const [w, d, H, target] of [[1, 1, 20, 1500], [0.2, 2, 6, 300]]) {
      const v = X.mesh([{ tris: G.boxPart('c', [[0, 0, 0, w, d, H]]).tris, mat: 'steel', t: 0 }], target), L = X.loads(v, { self: true }), t = Date.now(), r = await go(v, L.F, { M: X.nodalMass(v, 0), buckling: true });
      const E = M.steel.E, A = w * d, I = d * w ** 3 / 12, q = M.steel.rho * A, f = 3.516 / (2 * Math.PI) * Math.sqrt(E * I / (q * H ** 4)), lam = 7.837 * E * I / (q * 9.80665 * H ** 3);
      console.log(`column ${w} x ${d} x ${H}, ${v.n} el, ${Date.now() - t} ms: f1 ${r.modes[0].f.toFixed(3)} Hz vs ${f.toFixed(3)} (${((r.modes[0].f / f - 1) * 100).toFixed(1)} %), f2 ${r.modes[1].f.toFixed(3)}, self-weight buckling ${r.buckling.factor.toFixed(1)} vs ${lam.toFixed(1)} (${((r.buckling.factor / lam - 1) * 100).toFixed(1)} %)`);
    }
  }
  for (const [f, cfg] of [['twisting-tower/models/T001.json', [['none', 0], ['concrete', 0], ['concrete', 0.4]]], ['wave-canopy/models/C050.json', [['timber', 0.2], ['timber', 0.2], ['steel', 0.02]]], ['louvred-facade/models/F010.json', [['concrete', 0], ['none', 0], ['aluminium', 0]]]]) {
    const parts = sample(f).map((p, i) => ({ ...p, mat: cfg[i][0], t: cfg[i][1] })), t = Date.now(), v = X.mesh(parts, 8000), tm = Date.now() - t;
    const L = X.loads(v, { self: true, live: 1000, seismic: 0.05, dir: [1, 0] }), r = await go(v, L.F, { M: X.nodalMass(v, 300), buckling: true }); let mx = 0; for (let i = 0; i < r.U.length; i += 3) mx = Math.max(mx, Math.hypot(r.U[i], r.U[i + 1], r.U[i + 2]));
    console.log(f, `${v.nx}x${v.ny}x${v.nz} h ${v.h.toFixed(2)}, ${v.n} el, lost ${v.lost}, thin ${(v.thin * 100).toFixed(0)} %, mass ${(L.tot.mass / 1e3).toFixed(0)} t, mesh ${tm} ms, solve ${Date.now() - t - tm} ms, ${r.it} it res ${r.res.toExponential(1)}, umax ${(mx * 1e3).toFixed(1)} mm, vMmax ${(r.vm.reduce((a, b) => Math.max(a, b), 0) / 1e6).toFixed(1)} MPa, modes ${r.modes.map((q) => q.f.toFixed(2)).join(' ')} Hz, buckling ${r.buckling.factor.toFixed(1)}, Rz/W ${(r.R[2] / (L.tot.self + L.tot.live)).toFixed(4)}`);
  }
})();
