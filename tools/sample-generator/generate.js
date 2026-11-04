// Usage: node tools/sample-generator/generate.js   (writes samples/<study>/data.csv, settings.json and models/*.json)
// Paramorph sample generator — parametric geometry → three.js JSON (r70 ObjectLoader format) + CSV
const fs = require('fs'), path = require('path');
const OUT = process.argv[2] || path.join(__dirname, '../../samples');
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const uuid = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });

class Mesh {
  constructor() { this.p = []; this.n = []; this.e = []; }
  tri(a, b, c) {
    const u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], v = [c[0]-a[0], c[1]-a[1], c[2]-a[2]];
    let n = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
    const l = Math.hypot(...n) || 1; n = n.map((x) => x / l);
    for (const q of [a, b, c]) { this.p.push(...q.map(r4)); this.n.push(...n.map(r4)); }
  }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
  edge(a, b) { this.e.push(...a.map(r4), ...b.map(r4)); }
  box(cx, cy, cz, w, d, h, rot = 0, edges = true) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const P = (x, y, z) => [cx + x * c - y * s, cy + x * s + y * c, cz + z];
    const v = [P(-w/2,-d/2,0), P(w/2,-d/2,0), P(w/2,d/2,0), P(-w/2,d/2,0), P(-w/2,-d/2,h), P(w/2,-d/2,h), P(w/2,d/2,h), P(-w/2,d/2,h)];
    const F = [[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
    F.forEach((f) => this.quad(v[f[0]], v[f[1]], v[f[2]], v[f[3]]));
    if (edges) [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]].forEach(([a, b]) => this.edge(v[a], v[b]));
  }
  cyl(cx, cy, z0, z1, r, seg = 10) {
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * Math.PI * 2, a1 = (i + 1) / seg * Math.PI * 2;
      const p = (a, z) => [cx + r * Math.cos(a), cy + r * Math.sin(a), z];
      this.quad(p(a0, z0), p(a1, z0), p(a1, z1), p(a0, z1));
    }
  }
}

function sceneJSON(parts) {
  const geometries = [], materials = [], children = [];
  parts.forEach(({ mesh, color, opacity = 1, line = 0x2a2a28, ground = false }) => {
    if (mesh.p.length) {
      const g = uuid(), m = uuid();
      geometries.push({ uuid: g, type: 'BufferGeometry', data: { attributes: {
        position: { itemSize: 3, type: 'Float32Array', array: mesh.p },
        normal: { itemSize: 3, type: 'Float32Array', array: mesh.n } } } });
      materials.push({ uuid: m, type: 'MeshLambertMaterial', color, ambient: color, emissive: 0, side: 2, transparent: opacity < 1, opacity });
      children.push({ uuid: uuid(), type: 'Mesh', userData: ground ? { ground: true } : {}, geometry: g, material: m, matrix: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1] });
    }
    if (mesh.e.length) {
      const g = uuid(), m = uuid();
      geometries.push({ uuid: g, type: 'BufferGeometry', data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array: mesh.e } } } });
      materials.push({ uuid: m, type: 'LineBasicMaterial', color: line, linewidth: 1, transparent: true, opacity: 0.55 });
      children.push({ uuid: uuid(), type: 'Line', mode: 1, userData: { mode: 1 }, geometry: g, material: m, matrix: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1] });
    }
  });
  return { metadata: { version: 4.3, type: 'Object', generator: 'Paramorph sample generator' }, geometries, materials,
    object: { uuid: uuid(), type: 'Scene', matrix: [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1], children } };
}

const GREY = 0xdcdcd7, DARK = 0x3a3a37, ORANGE = 0xff4f00, GLASS = 0xbfd3dd;
const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
const jitter = (v, pct) => v * (1 + (rnd() - 0.5) * 2 * pct);
const cart = (...arrs) => arrs.reduce((a, b) => a.flatMap((x) => b.map((y) => [...x, y])), [[]]);

function writeStudy(name, header, rows, settings) {
  const dir = path.join(OUT, name);
  fs.writeFileSync(path.join(dir, 'data.csv'), [header.join(','), ...rows.map((r) => r.join(','))].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings, null, 2));
  console.log(name, rows.length, 'designs');
}

/* ---------- 1. Wave Canopy ---------- */
function canopy() {
  const name = 'wave-canopy'; fs.mkdirSync(path.join(OUT, name, 'models'), { recursive: true });
  const rows = [];
  cart([18, 24, 30, 36], [2, 3.5, 5], [1, 2, 3], [4, 6]).forEach(([L, H, W, C], i) => {
    const id = `C${String(i + 1).padStart(3, '0')}`;
    const D = L * 0.6, N = 18, base = 4.5;
    const z = (u, v) => base + H * Math.sin(Math.PI * u) * 0.6 + 0.45 * H * Math.sin(2 * Math.PI * W * v) * Math.sin(Math.PI * u);
    const roof = new Mesh(), roof2 = new Mesh(), cols = new Mesh();
    let area = 0;
    for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
      const P = (u, v) => [(u - 0.5) * L, (v - 0.5) * D, z(u, v)];
      const p00 = P(a/N, b/N), p10 = P((a+1)/N, b/N), p11 = P((a+1)/N, (b+1)/N), p01 = P(a/N, (b+1)/N);
      ((Math.floor(a / 3) + Math.floor(b / 3)) % 2 ? roof2 : roof).quad(p00, p10, p11, p01);
      if (b % 3 === 0) roof.edge(p00, p10);
      if (a % 3 === 0) roof.edge(p00, p01);
      const ax = [p10[0]-p00[0], p10[1]-p00[1], p10[2]-p00[2]], bx = [p01[0]-p00[0], p01[1]-p00[1], p01[2]-p00[2]];
      area += Math.hypot(ax[1]*bx[2]-ax[2]*bx[1], ax[2]*bx[0]-ax[0]*bx[2], ax[0]*bx[1]-ax[1]*bx[0]);
    }
    const per = C / 2;
    for (let k = 0; k < per; k++) for (const sv of [0.08, 0.92]) {
      const u = (k + 0.5) / per, x = (u - 0.5) * L, y = (sv - 0.5) * D;
      cols.cyl(x, y, 0, z(u, sv), 0.18 + L / 220);
    }
    const ground = new Mesh(); ground.box(0, 0, -0.05, L * 1.15, D * 1.25, 0.05, 0, false);
    fs.writeFileSync(path.join(OUT, name, 'models', id + '.json'), JSON.stringify(sceneJSON([
      { mesh: ground, color: 0xf2f2ef, ground: true }, { mesh: roof, color: GREY }, { mesh: roof2, color: 0xc9c9c3 }, { mesh: cols, color: ORANGE }])));
    const footprint = L * D;
    const steel = jitter(area * (0.028 + 0.0011 * L / per) + C * 0.35 * (base + H), 0.03);
    const defl = jitter(Math.pow(L / per, 3) * 0.25 / (1 + H * 0.55) / (1 + 0.25 * W), 0.05);
    const shade = Math.min(98, jitter(72 + 6 * W - 2.2 * H + 0.15 * L, 0.03));
    const daylight = Math.max(20, jitter(30 + 4.5 * H + 3 * W - 0.2 * L, 0.04));
    const cost = jitter(steel * 2.9 + area * 0.21, 0.02);
    rows.push([id, L, H, W, C, area.toFixed(1), footprint.toFixed(1), steel.toFixed(2), defl.toFixed(1), shade.toFixed(1), daylight.toFixed(1), cost.toFixed(1), `images/${id}.png`, `models/${id}.json`]);
  });
  writeStudy(name, ['Name', 'in:Span [m]', 'in:Rise [m]', 'in:Waves', 'in:Columns', 'out:Roof area [m2]', 'out:Covered area [m2]', 'out:Steel [t]', 'out:Deflection [mm]', 'out:Shade [%]', 'out:Daylight [%]', 'out:Cost [k$]', 'img', 'threeD'], rows,
    { studyInfo: { name: 'Wave Canopy', date: '2026' }, dimScales: {}, dimTicks: {}, dimMark: { 'Deflection [mm]': { value: '150', prefix: 'L/200' } },
      objectives: { 'Steel [t]': { dir: 'min', w: 1 }, 'Deflection [mm]': { dir: 'min', w: 1 }, 'Shade [%]': { dir: 'max', w: 1 } } });
}

/* ---------- 2. Twisting Tower ---------- */
function tower() {
  const name = 'twisting-tower'; fs.mkdirSync(path.join(OUT, name, 'models'), { recursive: true });
  const rows = [];
  cart([20, 30, 40, 50], [0, 45, 90, 135], [0, 0.15, 0.3], [28, 36]).forEach(([F, T, TP, P], i) => {
    const id = `T${String(i + 1).padStart(3, '0')}`;
    const slabs = new Mesh(), core = new Mesh(), glass = new Mesh();
    const fh = 3.6;
    let gfa = 0, facade = 0;
    for (let f = 0; f < F; f++) {
      const t = f / Math.max(1, F - 1), w = P * (1 - TP * t), rot = (T * Math.PI / 180) * t;
      slabs.box(0, 0, f * fh, w, w, 0.35, rot, f % 2 === 0);
      glass.box(0, 0, f * fh + 0.35, w * 0.97, w * 0.97, fh - 0.35, rot, false);
      gfa += w * w; facade += 4 * w * fh;
    }
    core.box(0, 0, 0, P * 0.28, P * 0.28, F * fh + 4, 0, true);
    const ground = new Mesh(); ground.box(0, 0, -0.1, P * 2.4, P * 2.4, 0.1, 0, false);
    fs.writeFileSync(path.join(OUT, name, 'models', id + '.json'), JSON.stringify(sceneJSON([
      { mesh: ground, color: 0xf2f2ef, ground: true }, { mesh: glass, color: GLASS, opacity: 0.45 }, { mesh: slabs, color: GREY }, { mesh: core, color: ORANGE }])));
    const Hm = F * fh;
    const wind = jitter(100 * Math.pow(Hm / 180, 1.6) * (1 - 0.0022 * T) * (1 - 0.9 * TP), 0.03);
    const solar = jitter(185 - 0.12 * T + 40 * TP - 0.4 * F, 0.03);
    const views = Math.min(99, jitter(48 + 0.9 * F + 0.08 * T + 12 * TP, 0.03));
    const carbon = jitter(gfa * (0.42 + 0.0035 * F + 0.0008 * T), 0.03) / 1000;
    const efficiency = jitter(100 * (1 - (P * 0.28) ** 2 / (P * P * (1 - TP / 2) ** 2)) , 0.01);
    rows.push([id, F, T, TP, P, Math.round(gfa), Math.round(facade), Hm.toFixed(1), wind.toFixed(1), solar.toFixed(1), views.toFixed(1), carbon.toFixed(2), efficiency.toFixed(1), `images/${id}.png`, `models/${id}.json`]);
  });
  writeStudy(name, ['Name', 'in:Floors', 'in:Twist [deg]', 'in:Taper', 'in:Plate [m]', 'out:GFA [m2]', 'out:Facade [m2]', 'out:Height [m]', 'out:Wind load index', 'out:Solar gain [kWh/m2]', 'out:Views [%]', 'out:Embodied carbon [kt]', 'out:Floor efficiency [%]', 'img', 'threeD'], rows,
    { studyInfo: { name: 'Twisting Tower', date: '2026' }, dimScales: {}, dimTicks: {}, dimMark: { 'Floor efficiency [%]': { value: '80', prefix: 'min' } },
      objectives: { 'GFA [m2]': { dir: 'max', w: 1 }, 'Wind load index': { dir: 'min', w: 1 }, 'Embodied carbon [kt]': { dir: 'min', w: 1 } } });
}

/* ---------- 3. Louvred Facade ---------- */
function facade() {
  const name = 'louvred-facade'; fs.mkdirSync(path.join(OUT, name, 'models'), { recursive: true });
  const rows = [];
  const OR = { 90: 'East', 180: 'South', 270: 'West' };
  cart([0.2, 0.4, 0.6, 0.8], [0.6, 0.9, 1.2], [0, 30, 60], [90, 180, 270]).forEach(([d, s, a, o], i) => {
    const id = `F${String(i + 1).padStart(3, '0')}`;
    const W = 12, H = 7.2;
    const wall = new Mesh(), glass = new Mesh(), fins = new Mesh();
    wall.box(0, 0.15, 0, W + 0.6, 0.3, 0.4); wall.box(0, 0.15, H - 0.4, W + 0.6, 0.3, 0.4);
    for (let k = 0; k <= 4; k++) wall.box(-W / 2 + k * W / 4, 0.15, 0, 0.18, 0.3, H);
    glass.box(0, 0.2, 0.4, W, 0.04, H - 0.8, 0, false);
    const n = Math.floor(W / s);
    for (let k = 0; k <= n; k++) {
      const x = -W / 2 + k * (W / n);
      fins.box(x, -d / 2 - 0.05, 0.4, 0.04, d, H - 0.8, a * Math.PI / 180, true);
    }
    const ground = new Mesh(); ground.box(0, -1.5, -0.05, W + 4, 6, 0.05, 0, false);
    fs.writeFileSync(path.join(OUT, name, 'models', id + '.json'), JSON.stringify(sceneJSON([
      { mesh: ground, color: 0xf2f2ef, ground: true }, { mesh: wall, color: GREY }, { mesh: glass, color: GLASS, opacity: 0.5 }, { mesh: fins, color: ORANGE }])));
    const ratio = d / s, sun = o === 180 ? 1 : o === 270 ? 1.18 : 0.92;
    const shading = Math.min(0.92, ratio * (0.75 + 0.006 * a));
    const cooling = jitter(sun * 118 * (1 - 0.62 * shading), 0.03);
    const da = Math.max(18, jitter(78 - 55 * shading + 6 * (o === 180 ? 1 : 0), 0.03));
    const glare = Math.max(0, jitter(sun * 420 * (1 - 0.95 * shading), 0.05));
    const view = Math.max(15, jitter(96 - 70 * ratio * (0.6 + 0.008 * a), 0.02));
    const cost = jitter(140 + 520 * d * (W / s) / W + 0.4 * a, 0.02);
    rows.push([id, d, s, a, o, OR[o], cooling.toFixed(1), da.toFixed(1), Math.round(glare), view.toFixed(1), cost.toFixed(0), `images/${id}.png`, `models/${id}.json`]);
  });
  writeStudy(name, ['Name', 'in:Fin depth [m]', 'in:Fin spacing [m]', 'in:Fin angle [deg]', 'in:Orientation [deg]', 'Facing', 'out:Cooling [kWh/m2]', 'out:Daylight autonomy [%]', 'out:Glare [h/yr]', 'out:View [%]', 'out:Cost [$/m2]', 'img', 'threeD'], rows,
    { studyInfo: { name: 'Louvred Facade', date: '2026' }, dimScales: {}, dimTicks: {}, dimMark: { 'Daylight autonomy [%]': { value: '55', prefix: 'LEED' } },
      objectives: { 'Cooling [kWh/m2]': { dir: 'min', w: 2 }, 'Daylight autonomy [%]': { dir: 'max', w: 1 }, 'Glare [h/yr]': { dir: 'min', w: 1 } } });
}

canopy(); tower(); facade();
