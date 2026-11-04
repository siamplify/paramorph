// Renders a PNG preview for every model in samples/<study>/models with three.js r70.
// Usage: npm i -D playwright && npx playwright install chromium && node tools/sample-generator/render.js
// © 2026 Siam Rahman · MIT License
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const OUT = process.argv[2] || path.join(__dirname, '../../samples');
const VIEW = { 'wave-canopy': [1.15, -1.25, 0.75], 'twisting-tower': [1.05, -1.3, 0.5, 1.75], 'louvred-facade': [0.85, -1.55, 0.55] };
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 900, height: 700 } });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.setContent('<html><body style="margin:0;background:#fff"><canvas id="c" width="800" height="600"></canvas></body></html>');
  await p.addScriptTag({ path: path.join(__dirname, '../../assets/vendor/three-r70/three.min.js') });
  await p.evaluate(() => {
    const canvas = document.getElementById('c');
    window.R = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    R.setSize(800, 600, false); R.setClearColor(0x000000, 0);
    window.render = (json, dir) => {
      const scene = new THREE.Scene();
      const obj = new THREE.ObjectLoader().parse(json); scene.add(obj);
      const box = new THREE.Box3();
      obj.traverse((o) => { if (o instanceof THREE.Line && o.userData && o.userData.mode === 1) o.mode = THREE.LinePieces; if ((o instanceof THREE.Mesh || o instanceof THREE.Line) && !(o.userData && o.userData.ground)) box.union(new THREE.Box3().setFromObject(o)); });
      scene.add(new THREE.AmbientLight(0x8c8c88));
      const d1 = new THREE.DirectionalLight(0xffffff, 0.75); d1.position.set(-0.6, -1, 1.4); scene.add(d1);
      const d2 = new THREE.DirectionalLight(0xffffff, 0.3); d2.position.set(1, 0.6, 0.5); scene.add(d2);
      const c = box.center(), s = box.size();
      const r = Math.max(s.x, s.y, s.z);
      const cam = new THREE.PerspectiveCamera(24, 4 / 3, r / 100, r * 50); cam.up.set(0, 0, 1);
      const dist = r * (dir[3] || 1.42);
      cam.position.set(c.x + dir[0] * dist, c.y + dir[1] * dist, c.z + dir[2] * dist);
      cam.lookAt(c);
      R.render(scene, cam);
      return R.domElement.toDataURL('image/png');
    };
  });
  for (const study of Object.keys(VIEW)) {
    const dir = path.join(OUT, study); fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
    const files = fs.readdirSync(path.join(dir, 'models'));
    for (const f of files) {
      const json = JSON.parse(fs.readFileSync(path.join(dir, 'models', f)));
      const url = await p.evaluate(([j, v]) => render(j, v), [json, VIEW[study]]);
      fs.writeFileSync(path.join(dir, 'images', f.replace('.json', '.png')), Buffer.from(url.split(',')[1], 'base64'));
    }
    console.log(study, files.length, 'images');
  }
  await b.close();
})();
