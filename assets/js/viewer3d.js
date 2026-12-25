/* ==========================================================================
   Paramorph — 3D viewer for Spectacles / three.js JSON (format 4.x)
   Loads three.js r70 lazily, the last release that reads legacy "Geometry" JSON.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const V = DE.viewer3d = {};
  let loading = null, ctx = null;

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
      document.head.appendChild(s);
    });
  }
  function ensureThree() {
    if (window.THREE && THREE.OrbitControls) return Promise.resolve();
    if (!loading) loading = loadScript('assets/vendor/three-r70/three.min.js').then(() => loadScript('assets/vendor/three-r70/OrbitControls.js'));
    return loading;
  }

  V.ensure = ensureThree; // also used by the simulation workspace

  function setup(host) {
    const W = host.clientWidth || 400, H = host.clientHeight || 300;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(window.devicePixelRatio || 1);
    renderer.setSize(W, H);
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);
    const camera = new THREE.PerspectiveCamera(40, W / H, 0.01, 100000);
    camera.up.set(0, 0, 1);
    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    const scene = new THREE.Scene();
    let alive = true;
    const loop = () => { if (!alive) return; controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); };
    loop();
    const ro = new ResizeObserver(() => {
      const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
      renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
    });
    ro.observe(host);
    return { host, renderer, camera, controls, scene, dispose() { alive = false; ro.disconnect(); renderer.dispose && renderer.dispose(); host.innerHTML = ''; } };
  }

  V.show = async function (host, url) {
    host.innerHTML = '<p class="media__msg">Loading 3D model…</p>';
    try {
      await ensureThree();
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = await res.json();
      if (ctx) ctx.dispose();
      host.innerHTML = '';
      ctx = setup(host);
      const obj = new THREE.ObjectLoader().parse(json);
      const scene = ctx.scene;
      scene.add(obj);
      scene.add(new THREE.AmbientLight(0x8a8a8a));
      const dl = new THREE.DirectionalLight(0xffffff, 0.7); dl.position.set(1, -2, 3); scene.add(dl);
      const dl2 = new THREE.DirectionalLight(0xffffff, 0.35); dl2.position.set(-2, 1, 1); scene.add(dl2);

      // Line pieces + fit camera to the model (ignoring any ground plane)
      const box = new THREE.Box3();
      obj.traverse((o) => {
        if (o instanceof THREE.Line && o.userData && o.userData.mode === 1) o.mode = THREE.LinePieces;
        if ((o instanceof THREE.Mesh || o instanceof THREE.Line) && !(o.userData && o.userData.ground)) box.union(new THREE.Box3().setFromObject(o));
      });
      if (box.empty()) box.setFromObject(obj);
      const c = box.center(), size = box.size();
      const r = Math.max(size.x, size.y, size.z) || 1;
      ctx.controls.target.copy(c);
      ctx.camera.position.set(c.x + r * 1.3, c.y - r * 1.5, c.z + r * 1.0);
      ctx.camera.near = r / 1000; ctx.camera.far = r * 100; ctx.camera.updateProjectionMatrix();
      ctx.controls.update();
    } catch (e) {
      host.innerHTML = '<p class="media__msg">Could not load the 3D model.<br><small>' + DE.util.esc(e.message) + '</small></p>';
    }
  };

  V.dispose = function () { if (ctx) { ctx.dispose(); ctx = null; } };
})(window.DE);
