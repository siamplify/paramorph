// node tools/sim-tests/wind.test.cjs [cells]   Surface-mounted cube in a boundary layer.
const { load, makeWorker } = require('./harness.cjs'); const DE = load('geometry', 'wind'); const W = DE.wind, G = DE.simGeometry;
const cells = +process.argv[2] || 400000, terrain = process.argv[3] || 'I', H = +process.argv[4] || 6;
const turb = process.argv[5] !== 'smooth';
const cube = G.boxPart('cube', [[0, 0, 0, 6, 6, H]]);
const dom = W.prepare(cube.tris, { dir: 270, cells, domain: +process.argv[6] || 1 });
console.log(`grid ${dom.nx}x${dom.ny}x${dom.nz}, h ${dom.h.toFixed(3)} m, ${dom.cross} cells across, blockage ${(dom.blockage * 100).toFixed(1)} %`);
const t0 = Date.now();
W.run(dom, { terrain, dir: 270, turbulence: turb, average: +process.argv[7] || 3, workers: 2, makeWorker: makeWorker(W.kernelSource) }, {
  error: (e) => { console.error('ERROR', e); process.exit(1); },
  done: (r) => {
    const s = (Date.now() - t0) / 1000, { nx, ny, nz, h } = dom;
    console.log(`${r.steps} steps in ${s.toFixed(0)} s = ${(r.steps * nx * ny * nz / s / 1e6).toFixed(1)} MLUPS; drift ${(r.drift * 100).toFixed(1)} %, rms ${r.rmsCd.toFixed(3)}`);
    console.log('approach u at roof height', r.uApproach.toFixed(3)); console.log('Cd', r.Cf[0].toFixed(3), 'Cl', r.Cf[1].toFixed(3), 'Cz', r.Cf[2].toFixed(3));
    const at = (x, y, z) => { const i = Math.floor(x / h), j = Math.floor(y / h), k = Math.floor(z / h); return r.cp[(i * ny + j) * nz + k]; };
    const x0 = dom.base[0] - 3, yc = dom.base[1];
    console.log('Cp windward', [0.2, 0.4, 0.6, 0.8, 0.95].map((q) => at(x0 - h * 0.7, yc, q * H).toFixed(2)).join(' '));
    console.log('Cp roof    ', [0.1, 0.3, 0.5, 0.7, 0.9].map((q) => at(x0 + 6 * q, yc, H + h * 0.7).toFixed(2)).join(' '));
    console.log('Cp leeward ', [0.2, 0.5, 0.8].map((q) => at(x0 + 6 + h * 0.7, yc, q * H).toFixed(2)).join(' '));
    console.log('Cp side    ', [0.1, 0.5, 0.9].map((q) => at(x0 + 6 * q, yc + 3 + h * 0.7, H / 2).toFixed(2)).join(' '));
    // profile kept at 60 % of the approach length?
    const xi = Math.round(0.4 * x0 / h); for (const q of [0, 1, 2, 4, 8]) { let m = 0, sd = 0; for (let y = 0; y < ny; y++) { m += r.u[(xi * ny + y) * nz + q] / ny; sd += r.sd[(xi * ny + y) * nz + q] / ny; } console.log(` z ${((q + .5) * h).toFixed(1)} m: u/U_H ${m.toFixed(3)} (target ${r.profile[q].toFixed(3)}), sigma ${sd.toFixed(3)}`); }
    // reattachment length behind the cube
    let xr = 0; for (let i = Math.ceil((x0 + 6) / h) + 1; i < nx; i++) if (r.u[(i * ny + Math.floor(yc / h)) * nz] < 0) xr = i * h - x0 - 6; console.log('reattachment X/H', (xr / H).toFixed(2));
  }
});
