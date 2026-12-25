# python tools/sim-tests/gpu.test.py [cells]   Same cube on the processor and the graphics card (needs playwright + chromium).
import subprocess, sys, time, os
from playwright.sync_api import sync_playwright
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'); cells = int(sys.argv[1]) if len(sys.argv) > 1 else 30000
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8125'], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(channel='chromium', args=['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        g = b.new_page(); g.on('console', lambda m: print('log', m.text[:400]) if m.type in ('error', 'warning') else None); g.route('**/fonts.g*', lambda r: r.abort()); g.goto('http://localhost:8125/')
        print('adapter', g.evaluate("DE.wind.gpuInfo().then(i => i && { name: i.name, maxCells: DE.wind.gpuMaxCells(i), slow: i.slow })"))
        for turb in ('false', 'true'):
            print('inflow turbulence', turb, g.evaluate("""async ([cells, turb]) => {
              const W = DE.wind, dom = W.prepare(DE.simGeometry.boxPart('c', [[0, 0, 0, 6, 6, 6]]).tris, { dir: 300, cells });
              const run = (gpu) => new Promise((ok, no) => { const t = Date.now(); W.run(dom, { dir: 300, terrain: 'II', turbulence: turb, workers: 2, average: 0.6, gpu }, { done: (r) => ok({ r, s: (Date.now() - t) / 1000 }), error: (e) => no(new Error(e)) }); });
              const a = await run(false), c = await run(true); let d = 0, n = 0, m = 0; for (let i = 0; i < a.r.u.length; i++) { if (dom.cells[i]) continue; const e = Math.abs(a.r.u[i] - c.r.u[i]); d += e; m = Math.max(m, e); n++; }
              const s = (q) => q.r.series.slice(0, 200), k = Math.min(10, a.r.series.length) - 1;
              return { grid: [dom.nx, dom.ny, dom.nz].join('x'), steps: a.r.steps, cpu: { Cd: a.r.Cf[0], Cl: a.r.Cf[1], Cm: a.r.Cm[0], Ct: a.r.Ct, s: a.s }, gpu: { Cd: c.r.Cf[0], Cl: c.r.Cf[1], Cm: c.r.Cm[0], Ct: c.r.Ct, s: c.s, device: c.r.device }, meanDiffU: d / n, maxDiffU: m, early: [a.r.series[k][1], c.r.series[k][1]] };
            }""", [cells, turb == 'true']))
        b.close()
finally: srv.kill()
