// node tools/sim-tests/solar.test.cjs   Prints sun positions, clear sky and tilted totals for Dhaka as JSON.
const { load, makeWorker } = require('./harness.cjs'); const DE = load('geometry', 'solar'); const S = DE.solar, G = DE.simGeometry;
const lat = 23.81, lon = 90.41, tz = 6, alt = 8, TL = 4, out = { pts: [], tilt: {} };
for (const m of [1, 4, 7, 10]) for (let h = 6.5; h < 18; h += 1.5) { const ms = Date.UTC(2025, m - 1, 15) + (h - tz) * 36e5, p = S.position(ms, lat, lon); if (p.zenith < 88) out.pts.push({ ms, z: p.zenith, az: p.azimuth, ...S.clearSky(p.zenith, p.r2, alt, TL) }); }
const per = S.period({ lat, lon, tz, alt, TL, cloud: 0, m0: 1, d0: 1, m1: 12, d1: 31, h0: 0, h1: 24 });
out.ghi = per.ghi; out.suns = per.suns.length;
// unshaded faces: up, south, east, north, west + a face in a deep pit
const f = { n: 5, c: Float32Array.from([0, 0, 5, 0, 0, 5, 0, 0, 5, 0, 0, 5, 0, 0, 5]), nn: Float32Array.from([0, 0, 1, 0, -1, 0, 1, 0, 0, 0, 1, 0, -1, 0, 0]) };
S.run(new Float32Array(0), f, per, { workers: 1, albedo: 0.2, eps: 1e-3, twoSided: false, makeWorker: makeWorker(S.kernelSource) }, { done: (r) => {
  out.tilt = Array.from(r.Wh); out.svf = Array.from(r.svf);
  // shading: an infinite wall to the south hides the sky below 45 degrees
  const wall = G.boxPart('w', [[0, -10.5, 0, 4000, 1, 10]]).tris; const g = { n: 1, c: Float32Array.from([0, 0, 0]), nn: Float32Array.from([0, 0, 1]) };
  S.run(wall, g, per, { workers: 1, albedo: 0, eps: 1e-3, twoSided: false, makeWorker: makeWorker(S.kernelSource) }, { done: (q) => { out.svfWall = q.svf[0]; console.log(JSON.stringify(out)); } });
} });
