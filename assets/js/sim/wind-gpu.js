/* ==========================================================================
   Paramorph — wind simulation on the graphics card (WebGPU)
   Same equations, boundaries and constants as the CPU kernel in wind.js;
   tools/sim-tests/gpu.test.py compares the two. Data stays on this computer.
   © 2026 Siam Rahman · MIT License
   ========================================================================== */
(function (DE) {
  'use strict';
  const W = DE.wind;
  /** Resolves to { name, maxBytes } or null when the browser has no usable GPU. */
  W.gpuInfo = async function () {
    if (!navigator.gpu) return null;
    const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null); // single use: one device per adapter
    if (!a) return null;
    const i = a.info || {}; const name = [i.vendor, i.architecture || i.description].filter(Boolean).join(' ') || 'graphics card';
    return { adapter: a, name, slow: !!(a.isFallbackAdapter || i.isFallbackAdapter || /swiftshader|llvmpipe|basic render/i.test(name + (i.description || ''))), maxBytes: Math.min(a.limits.maxStorageBufferBindingSize, a.limits.maxBufferSize) };
  };
  W.gpuMaxCells = (info) => Math.floor(info.maxBytes / (19 * 4));

  const MODES = 36, BATCH = 20;
  const wgsl = (c) => `
    const NX=${c.nx}; const NY=${c.ny}; const NZ=${c.nz}; const N=${c.N}u; const M=${MODES}u;
    const CX=array<i32,19>(0,1,-1,0,0,0,0,1,-1,1,-1,1,-1,1,-1,0,0,0,0);
    const CY=array<i32,19>(0,0,0,1,-1,0,0,1,-1,-1,1,0,0,0,0,1,-1,1,-1);
    const CZ=array<i32,19>(0,0,0,0,0,1,-1,0,0,0,0,1,-1,-1,1,1,-1,-1,1);
    const OP=array<u32,19>(0,2,1,4,3,6,5,8,7,10,9,12,11,14,13,16,15,18,17);
    const FY=array<u32,19>(0,1,2,4,3,5,6,9,10,7,8,11,12,13,14,18,17,16,15);
    const FZ=array<u32,19>(0,1,2,3,4,6,5,7,8,9,10,13,14,11,12,17,18,15,16);
    const WT=array<f32,19>(0.33333333,0.05555556,0.05555556,0.05555556,0.05555556,0.05555556,0.05555556,0.02777778,0.02777778,0.02777778,0.02777778,0.02777778,0.02777778,0.02777778,0.02777778,0.02777778,0.02777778,0.02777778,0.02777778);
    struct S { k:u32, turb:u32, a:u32, b:u32 };
    @group(0) @binding(0) var<storage,read> f:array<f32>;
    @group(0) @binding(1) var<storage,read_write> g:array<f32>;
    @group(0) @binding(2) var<storage,read> flag:array<u32>;   // 1 = solid
    @group(0) @binding(3) var<storage,read> prof:array<f32>;   // profile[nz], sigma[nz], tauAdd[nx]
    @group(0) @binding(4) var<storage,read_write> acc:array<f32>;
    @group(0) @binding(5) var<storage,read> near:array<u32>;
    @group(0) @binding(6) var<storage,read> modes:array<vec4f>; // per mode: (ky,kz,ph,A) (a,0); then per step: (cos,sin,0,0), means
    @group(0) @binding(7) var<storage,read_write> inlet:array<vec4f>;
    @group(1) @binding(0) var<uniform> s:S;
    fn id(x:i32,y:i32,z:i32)->u32{ return u32((x*NY+y)*NZ+z); }
    fn rho(i:u32)->f32{ var r=0.0; for(var q=0u;q<19u;q++){ r+=f[q*N+i]; } return r; }
    fn pull(q0:u32,x:i32,y:i32,z:i32)->f32{
      var q=q0; let sx=x-CX[q0]; var sy=y-CY[q0]; var sz=z-CZ[q0];
      if(sy<0){sy=0;q=FY[q];} if(sy>=NY){sy=NY-1;q=FY[q];}
      if(sz<0){sz=0;q=FZ[q];} if(sz>=NZ){sz=NZ-1;q=FZ[q];}
      if(sx<0){ let r=rho(id(0,sy,sz)); let v=inlet[sy*NZ+sz]; let u=v.xyz; let cu=f32(CX[q])*u.x+f32(CY[q])*u.y+f32(CZ[q])*u.z; return WT[q]*(r+3.0*cu+4.5*cu*cu-1.5*dot(u,u)); }
      if(sx>=NX){ let j=id(NX-1,sy,sz); return f[q*N+j]-WT[q]*rho(j); }
      let i=id(sx,sy,sz);
      if(flag[i]==1u){ return f[OP[q0]*N+id(x,y,z)]; }
      return f[q*N+i];
    }
    @compute @workgroup_size(8,4,2) fn step(@builtin(global_invocation_id) G:vec3u){
      let z=i32(G.x); let y=i32(G.y); let x=i32(G.z); if(x>=NX||y>=NY||z>=NZ){return;} let i=id(x,y,z); if(flag[i]==1u){return;}
      var a:array<f32,19>; for(var q=0u;q<19u;q++){ a[q]=pull(q,x,y,z); }
      let r=a[0]+a[1]+a[2]+a[3]+a[4]+a[5]+a[6]+a[7]+a[8]+a[9]+a[10]+a[11]+a[12]+a[13]+a[14]+a[15]+a[16]+a[17]+a[18];
      let jx=a[1]-a[2]+a[7]-a[8]+a[9]-a[10]+a[11]-a[12]+a[13]-a[14];
      let jy=a[3]-a[4]+a[7]-a[8]-a[9]+a[10]+a[15]-a[16]+a[17]-a[18];
      let jz=a[5]-a[6]+a[11]-a[12]-a[13]+a[14]+a[15]-a[16]-a[17]+a[18];
      let xx=jx*jx; let yy=jy*jy; let zz=jz*jz; let r3=r/3.0;
      let pxx=a[1]+a[2]+a[7]+a[8]+a[9]+a[10]+a[11]+a[12]+a[13]+a[14]-r3-xx;
      let pyy=a[3]+a[4]+a[7]+a[8]+a[9]+a[10]+a[15]+a[16]+a[17]+a[18]-r3-yy;
      let pzz=a[5]+a[6]+a[11]+a[12]+a[13]+a[14]+a[15]+a[16]+a[17]+a[18]-r3-zz;
      let pxy=a[7]+a[8]-a[9]-a[10]-jx*jy; let pxz=a[11]+a[12]-a[13]-a[14]-jx*jz; let pyz=a[15]+a[16]-a[17]-a[18]-jy*jz;
      let Q=sqrt(pxx*pxx+pyy*pyy+pzz*pzz+2.0*(pxy*pxy+pxz*pxz+pyz*pyz));
      let t0=${c.tau0}+prof[u32(2*NZ+x)]; let om=1.0-2.0/(t0+sqrt(t0*t0+${c.cs2}*Q));
      let Pxx=4.5*(xx+om*pxx); let Pyy=4.5*(yy+om*pyy); let Pzz=4.5*(zz+om*pzz);
      let Pxy=9.0*(jx*jy+om*pxy); let Pxz=9.0*(jx*jz+om*pxz); let Pyz=9.0*(jy*jz+om*pyz);
      let A=r-1.5*(xx+yy+zz+om*(pxx+pyy+pzz)); var X=3.0*jx; var Y=3.0*jy; let Z=3.0*jz;
      if(z==0){ let d=1.0-${c.gcoef}*sqrt(xx+yy); X*=d; Y*=d; }
      let w1=0.05555556; let w2=0.02777778; g[i]=0.33333333*A;
      var e=w1*(A+Pxx); var d=w1*X; g[N+i]=e+d; g[2u*N+i]=e-d;
      e=w1*(A+Pyy); d=w1*Y; g[3u*N+i]=e+d; g[4u*N+i]=e-d;
      e=w1*(A+Pzz); d=w1*Z; g[5u*N+i]=e+d; g[6u*N+i]=e-d;
      var h=w2*(A+Pxx+Pyy); e=h+w2*Pxy; d=w2*(X+Y); g[7u*N+i]=e+d; g[8u*N+i]=e-d; e=h-w2*Pxy; d=w2*(X-Y); g[9u*N+i]=e+d; g[10u*N+i]=e-d;
      h=w2*(A+Pxx+Pzz); e=h+w2*Pxz; d=w2*(X+Z); g[11u*N+i]=e+d; g[12u*N+i]=e-d; e=h-w2*Pxz; d=w2*(X-Z); g[13u*N+i]=e+d; g[14u*N+i]=e-d;
      h=w2*(A+Pyy+Pzz); e=h+w2*Pyz; d=w2*(Y+Z); g[15u*N+i]=e+d; g[16u*N+i]=e-d; e=h-w2*Pyz; d=w2*(Y-Z); g[17u*N+i]=e+d; g[18u*N+i]=e-d;
    }
    // synthetic turbulence at the inlet plane
    @compute @workgroup_size(64) fn turb(@builtin(global_invocation_id) G:vec3u){
      let i=i32(G.x); if(i>=NY*NZ){return;} let z=i%NZ; let y=i/NZ; var u=vec3f(0.0);
      if(s.turb>0u){ let o=2u*M+s.k*(M+1u);
        for(var n=0u;n<M;n++){ let m=modes[2u*n]; let p=m.x*f32(y)+m.y*f32(z)+m.z; let c=modes[o+n]; u+=modes[2u*n+1u].xyz*(cos(p)*c.x-sin(p)*c.y); }
        u*=prof[u32(NZ+z)]; u.x-=modes[o+M].x; }
      inlet[i]=vec4f(prof[u32(z)]+u.x,u.y,u.z,0.0);
    }
    // momentum exchange, summed per near-wall cell: (Fx,Fy,Fz,Mz)
    @compute @workgroup_size(64) fn load(@builtin(global_invocation_id) G:vec3u){
      if(G.x>=arrayLength(&near)){return;} let i=near[G.x]; if(i==0xffffffffu){return;} let z=i32(i)%NZ; let y=(i32(i)/NZ)%NY; let x=i32(i)/(NY*NZ); var F=vec3f(0.0);
      for(var q=1u;q<19u;q++){ let sx=x-CX[q]; if(sx<0||sx>=NX){continue;} let sy=clamp(y-CY[q],0,NY-1); let sz=clamp(z-CZ[q],0,NZ-1);
        if(flag[id(sx,sy,sz)]==1u){ let v=f[OP[q]*N+i]; F-=2.0*v*vec3f(f32(CX[q]),f32(CY[q]),f32(CZ[q])); } }
      let k=G.x*4u; acc[k]+=F.x; acc[k+1u]+=F.y; acc[k+2u]+=F.z; acc[k+3u]+=(f32(x)+0.5-${c.bx})*F.y-(f32(y)+0.5-${c.by})*F.x;
    }
    fn mom(i:u32)->vec4f{ var a:array<f32,19>; var r=0.0; for(var q=0u;q<19u;q++){ a[q]=f[q*N+i]; r+=a[q]; }
      return vec4f(a[1]-a[2]+a[7]-a[8]+a[9]-a[10]+a[11]-a[12]+a[13]-a[14], a[3]-a[4]+a[7]-a[8]-a[9]+a[10]+a[15]-a[16]+a[17]-a[18], a[5]-a[6]+a[11]-a[12]-a[13]+a[14]+a[15]-a[16]-a[17]+a[18], r/3.0); }
    @compute @workgroup_size(8,4,2) fn mean(@builtin(global_invocation_id) G:vec3u){
      let z=i32(G.x); let y=i32(G.y); let x=i32(G.z); if(x>=NX||y>=NY||z>=NZ){return;} let i=id(x,y,z); if(flag[i]==1u){return;}
      let m=mom(i); let k=i*5u; acc[k]+=m.x; acc[k+1u]+=m.y; acc[k+2u]+=m.z; acc[k+3u]+=m.w; acc[k+4u]+=dot(m.xyz,m.xyz);
    }
    @compute @workgroup_size(8,4,2) fn snap(@builtin(global_invocation_id) G:vec3u){
      let z=i32(G.x); let y=i32(G.y); let x=i32(G.z); if(x>=NX||y>=NY||z>=NZ){return;} let i=id(x,y,z); let k=i*5u; if(flag[i]==1u){return;}
      let m=mom(i); acc[k]=m.x; acc[k+1u]=m.y; acc[k+2u]=m.z; acc[k+3u]=m.w;
    }`;

  /** Backend used by W.run. c: setup from wind.js. on: { load(step, F[3]), field(step, arrays), done(fields, layerLoads), error } */
  W.gpuRun = function (dom, c, on) {
    let dead = false, dev = null; const bufs = [];
    const stop = () => { dead = true; if (dev) { try { dev.destroy(); } catch (e) {} dev = null; } };
    (async () => {
      const info = await W.gpuInfo(); if (!info) throw new Error('No graphics card is available to this browser.');
      const { nx, ny, nz } = dom, N = nx * ny * nz, need = N * 19 * 4;
      if (need > info.maxBytes) throw new Error(`This mesh needs more graphics memory than the browser allows. The limit is about ${(W.gpuMaxCells(info) / 1e6).toFixed(1)} million cells.`);
      dev = await info.adapter.requestDevice({ requiredLimits: { maxStorageBufferBindingSize: Math.max(need, 134217728), maxBufferSize: Math.max(need, 268435456) } });
      const d = dev; d.lost.then((i) => { if (!dead) { dead = true; on.error('The graphics card stopped responding. Try a coarser mesh or the processor. ' + (i.message || '')); } });
      d.pushErrorScope('validation'); d.pushErrorScope('out-of-memory');
      const U = GPUBufferUsage, mk = (size, usage, data) => { const b = d.createBuffer({ size: Math.max(16, Math.ceil(size / 4) * 4), usage, mappedAtCreation: !!data }); if (data) { new data.constructor(b.getMappedRange()).set(data); b.unmap(); } bufs.push(b); return b; };
      const ST = U.STORAGE | U.COPY_DST | U.COPY_SRC;
      const f0 = mk(need, ST), f1 = mk(need, ST), flag = new Uint32Array(N); for (let i = 0; i < N; i++) flag[i] = dom.cells[i] ? 1 : 0;
      // undisturbed profile everywhere
      { const cx = [0, 1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0], a = new Float32Array(N); for (let q = 0; q < 19; q++) { const w = q === 0 ? 1 / 3 : q < 7 ? 1 / 18 : 1 / 36, row = Float32Array.from(c.profile, (u) => { const cu = cx[q] * u; return w * (3 * cu + 4.5 * cu * cu - 1.5 * u * u); }); for (let i = 0; i < N; i++) a[i] = flag[i] ? 0 : row[i % nz]; d.queue.writeBuffer(f0, q * N * 4, a); d.queue.writeBuffer(f1, q * N * 4, a); } }
      const near = []; for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) { const i = (x * ny + y) * nz + z; if (flag[i]) continue; let hit = false; for (let a = -1; a <= 1 && !hit; a++) for (let b = -1; b <= 1 && !hit; b++) for (let e = -1; e <= 1; e++) { if (x + a < 0 || x + a >= nx || y + b < 0 || y + b >= ny || z + e < 0 || z + e >= nz || Math.abs(a) + Math.abs(b) + Math.abs(e) > 2) continue; if (flag[((x + a) * ny + y + b) * nz + z + e]) { hit = true; break; } } if (hit) near.push(i); }
      const nn = Math.max(4, near.length); while (near.length < nn) near.push(0xffffffff);
      const prof = new Float32Array(2 * nz + nx); prof.set(c.profile); prof.set(c.sigma, nz); for (let x = 0; x < nx; x++) prof[2 * nz + x] = c.sponge(x);
      const T = c.turb ? W.turbulence(ny, nz, c.turb, c.sigma) : null, M = MODES, modes = new Float32Array(4 * (2 * M + BATCH * (M + 1)));
      if (T) T.modes.forEach((m, j) => { modes.set([m.ky, m.kz, m.ph % (2 * Math.PI), 0, m.a[0] * m.A * T.k[0], m.a[1] * m.A * T.k[1], m.a[2] * m.A * T.k[2], 0], j * 8); });
      const bFlag = mk(N * 4, ST, flag), bProf = mk(prof.byteLength, ST, prof), bNear = mk(nn * 4, ST, Uint32Array.from(near)), bModes = mk(modes.byteLength, ST, modes), bIn = mk(ny * nz * 16, ST), bLoad = mk(nn * 16, ST), bMean = mk(N * 20, ST), bSnap = mk(N * 20, ST), uni = mk(256 * BATCH, U.UNIFORM | U.COPY_DST);
      const uv = new Uint32Array(64 * BATCH); for (let k = 0; k < BATCH; k++) { uv[k * 64] = k; uv[k * 64 + 1] = T ? 1 : 0; } d.queue.writeBuffer(uni, 0, uv);
      const mod = d.createShaderModule({ code: wgsl({ nx, ny, nz, N, tau0: c.tau0.toFixed(8), cs2: (18 * Math.SQRT2 * c.Cs * c.Cs).toFixed(8), gcoef: c.gcoef.toFixed(8), bx: c.bx.toFixed(4), by: c.by.toFixed(4) }) });
      const lay = d.createBindGroupLayout({ entries: ['read-only-storage', 'storage', 'read-only-storage', 'read-only-storage', 'storage', 'read-only-storage', 'read-only-storage', 'storage'].map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } })) });
      const lay1 = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 } }] });
      const pl = d.createPipelineLayout({ bindGroupLayouts: [lay, lay1] }), pipe = {};
      for (const e of ['step', 'turb', 'load', 'mean', 'snap']) pipe[e] = await d.createComputePipelineAsync({ layout: pl, compute: { module: mod, entryPoint: e } });
      const bg = (a, b, acc) => d.createBindGroup({ layout: lay, entries: [a, b, bFlag, bProf, acc, bNear, bModes, bIn].map((buffer, binding) => ({ binding, resource: { buffer } })) });
      const G = [[f0, f1], [f1, f0]].map(([a, b]) => ({ load: bg(a, b, bLoad), mean: bg(a, b, bMean), snap: bg(a, b, bSnap) })), g1 = d.createBindGroup({ layout: lay1, entries: [{ binding: 0, resource: { buffer: uni, size: 16 } }] });
      const oom = await d.popErrorScope(), bad = await d.popErrorScope(); if (oom) throw new Error('Not enough graphics memory for this mesh.'); if (bad) throw new Error(bad.message);
      const wx = Math.ceil(nz / 8), wy = Math.ceil(ny / 4), wz = Math.ceil(nx / 2), wi = Math.ceil(ny * nz / 64), wn = Math.ceil(nn / 64);
      const read = async (buf, size) => { const r = d.createBuffer({ size, usage: U.COPY_DST | U.MAP_READ }), e = d.createCommandEncoder(); e.copyBufferToBuffer(buf, 0, r, 0, size); d.queue.submit([e.finish()]); await r.mapAsync(GPUMapMode.READ); const a = new Float32Array(r.getMappedRange().slice(0)); r.destroy(); return a; };
      const split = (a, n, s) => { const o = Array.from({ length: n }, () => new Float32Array(N)); for (let i = 0; i < N; i++) for (let k = 0; k < n; k++) o[k][i] = a[i * 5 + k] * s; return o; };
      let cur = 0, step = 0, nAvg = 0; const L = new Float64Array(nz * 3 + 1), zero = new Float32Array(nn * 4); let nL = 0;
      while (step < c.steps && !dead) {
        const n = Math.min(BATCH, c.steps - step);
        if (T) { const m = modes.subarray(8 * M); for (let k = 0; k < BATCH; k++) { const st = 2 * Math.floor((step + k) / 2), o = k * (M + 1) * 4; let mean = 0; T.modes.forEach((q, j) => { const w = (-q.kx * T.Uc * st) % (2 * Math.PI), cw = Math.cos(w), sw = Math.sin(w); m[o + j * 4] = cw; m[o + j * 4 + 1] = sw; mean += q.a[0] * q.A * T.k[0] * (q.mc * cw - q.ms * sw); }); m[o + M * 4] = mean; } d.queue.writeBuffer(bModes, 32 * M, m); }
        const enc = d.createCommandEncoder(), p = enc.beginComputePass();
        for (let k = 0; k < n; k++) {
          const g = G[cur]; p.setBindGroup(1, g1, [k * 256]); p.setBindGroup(0, g.load); if (T ? (step + k) % 2 === 0 : step + k === 0) { p.setPipeline(pipe.turb); p.dispatchWorkgroups(wi); }
          p.setPipeline(pipe.load); p.dispatchWorkgroups(wn); p.setPipeline(pipe.step); p.dispatchWorkgroups(wx, wy, wz); cur = 1 - cur;
          const s = step + k + 1; if (s > c.spin && s % 4 === 0) { p.setBindGroup(0, G[cur].mean); p.setPipeline(pipe.mean); p.dispatchWorkgroups(wx, wy, wz); nAvg++; }
        }
        step += n; const snap = step % c.snap === 0 && step < c.steps; if (snap) { p.setBindGroup(0, G[cur].snap); p.setPipeline(pipe.snap); p.dispatchWorkgroups(wx, wy, wz); }
        p.end(); d.queue.submit([enc.finish()]);
        const l = await read(bLoad, nn * 16); if (dead) return; d.queue.writeBuffer(bLoad, 0, zero);
        const F = [0, 0, 0], avg = step > c.spin; for (let i = 0; i < nn; i++) { if (near[i] === 0xffffffff) continue; const z = near[i] % nz; for (let a = 0; a < 3; a++) { F[a] += l[i * 4 + a]; if (avg) L[z * 3 + a] += l[i * 4 + a]; } if (avg) L[nz * 3] += l[i * 4 + 3]; } if (avg) nL += n;
        const field = snap ? split(await read(bSnap, N * 20), 4, 1) : null; if (dead) return;
        if (!isFinite(F[0]) || (field && !(field[0][N >> 1] < 10))) throw new Error('The flow solution became unstable. Try a finer mesh.');
        on.progress(step, F.map((v) => v / n), field);
      }
      if (dead) return; const fields = split(await read(bMean, N * 20), 5, 1 / (nAvg || 1)); if (dead) return; stop(); on.done(fields, L.map((v) => v / (nL || 1)), info.name);
    })().catch((e) => { if (!dead) { stop(); on.error(e.message || String(e)); } });
    return { stop };
  };
})(window.DE = window.DE || {});
