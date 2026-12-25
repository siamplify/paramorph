// Loads the browser modules in Node and gives them worker_threads-based workers.
const fs = require('fs'), path = require('path'), { Worker } = require('worker_threads');
global.window = global.window || {}; window.DE = window.DE || {};
const dir = path.join(__dirname, '../../assets/js/sim');
exports.load = (...names) => { names.forEach((n) => (0, eval)(fs.readFileSync(path.join(dir, n + '.js'), 'utf8'))); return window.DE; };
exports.makeWorker = (src) => () => {
  const w = new Worker("const {parentPort}=require('worker_threads');global.self=global;self.postMessage=(m,t)=>parentPort.postMessage(m,t);parentPort.on('message',(d)=>self.onmessage({data:d}));" + src, { eval: true });
  const o = { postMessage: (m, t) => w.postMessage(m, t), terminate: () => w.terminate() };
  w.on('message', (d) => o.onmessage({ data: d })); w.on('error', (e) => { console.error(e); o.onerror && o.onerror(e); });
  return o;
};
/** Triangles of a sample model (BufferGeometry JSON), ground excluded, one entry per part. */
exports.sample = (file) => {
  const j = JSON.parse(fs.readFileSync(path.join(__dirname, '../../samples', file), 'utf8'));
  return j.object.children.filter((c) => c.type === 'Mesh' && !(c.userData && c.userData.ground)).map((c) => ({ name: c.uuid, tris: Float32Array.from(j.geometries.find((g) => g.uuid === c.geometry).data.attributes.position.array) }));
};
