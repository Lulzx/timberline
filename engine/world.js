import { WORLD, HRES, CELL, TILES, SLOTS } from './config.js';
import { heightWGSL, surfaceWGSL, placeWGSL } from './shaders/worldgen.js';
import { clamp, lerp, smooth } from './math.js';

/** Generates the static world: heightfield, carved run, surface maps and every tree. */
export class World {
  /** sculpt(world, piste, trackRows) may edit heights and pisteMask before upload; sideTrails are extra narrow runs: { path: points | world => points, width, stand: grow trees along it even on steep ground }. */
  static async create(gpu, controlPoints, log = () => {}, { sculpt, sideTrails = [] } = {}) {
    const w = new World(), { device, queue } = gpu; w.gpu = gpu;
    log('Raising mountains', .05);
    const N = HRES, size = N * N * 4, S = GPUBufferUsage;
    const bandH = 512, hb = gpu.buffer(N * bandH * 4, S.STORAGE | S.COPY_SRC), rb = gpu.buffer(size, S.COPY_DST | S.MAP_READ), ub = gpu.buffer(16, S.UNIFORM | S.COPY_DST);
    const L = gpu.layout([{ visibility: 4, buffer: { type: 'storage' } }, { visibility: 4, buffer: {} }]);
    const pipe = await gpu.compute(gpu.module(heightWGSL, 'height'), 'genHeight', [L]), bg = gpu.group(L, [hb, ub]);
    for (let y = 0; y < N; y += bandH) {
      queue.writeBuffer(ub, 0, new Uint32Array([y, 0, 0, 0]));
      const e = device.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(pipe); p.setBindGroup(0, bg); p.dispatchWorkgroups(N / 16, bandH / 16); p.end();
      e.copyBufferToBuffer(hb, 0, rb, y * N * 4, N * bandH * 4); queue.submit([e.finish()]);
    }
    await rb.mapAsync(1); w.heights = new Float32Array(rb.getMappedRange().slice(0)); rb.destroy(); hb.destroy();
    log('Grooming the run', .4);
    await new Promise(r => { requestAnimationFrame(() => setTimeout(r)); setTimeout(r, 50); }); // paint before the CPU work below
    const main = carve(w, controlPoints, { keepTrack: !!sculpt });
    w.piste = main.piste;
    for (const { path, width = 9, stand } of sideTrails) {
      carve(w, typeof path === 'function' ? path(w) : path, { R: 70, tilt: 0, width: () => width, soft: 14, stand });
    }
    sculpt?.(w, w.piste, main.track);
    w.trackBytes = main.track?.reduce((sum, row) => sum + row.values.byteLength, 0) ?? 0;
    main.track = null;
    // Only height survives planting. Separate planes also avoid interleaving
    // 16 million pairs into a staging array on the CPU.
    const T = GPUTextureUsage;
    const upload = (data, label) => {
      const tex = gpu.texture(N, N, 'r32float', T.TEXTURE_BINDING | T.COPY_DST, { label });
      for (let y = 0; y < N; y += bandH) {
        queue.writeTexture({ texture: tex, origin: [0, y] }, data,
          { offset: y * N * 4, bytesPerRow: N * 4 }, [N, bandH]);
      }
      return tex;
    };
    w.heightTex = upload(w.heights, 'height');
    const pisteTex = upload(w.pisteMask, 'piste');
    w.pisteMask = null;
    log('Baking light', .8);
    const mips = Math.log2(N) + 1 | 0;
    w.normalTex = gpu.texture(N, N, 'rg16float', T.TEXTURE_BINDING | T.RENDER_ATTACHMENT, { mips, label: 'slope' });
    w.maskTex = gpu.texture(N, N, 'rgba8unorm', T.TEXTURE_BINDING | T.RENDER_ATTACHMENT, { mips, label: 'mask' });
    const sm = gpu.module(surfaceWGSL, 'surface');
    const uf = [{ visibility: 2, texture: { sampleType: 'unfilterable-float' } }], sL = gpu.layout(uf), surfaceLayout = gpu.layout([...uf, ...uf]);
    const mk = (entryPoint, targets) => device.createRenderPipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [entryPoint === 'fs' ? surfaceLayout : sL] }), vertex: { module: sm, entryPoint: 'vs' }, fragment: { module: sm, entryPoint, targets: targets.map(format => ({ format })) } });
    const [ps, pn, pm] = await Promise.all([mk('fs', ['rg16float', 'rgba8unorm']), mk('mip', ['rg16float']), mk('mip', ['rgba8unorm'])]);
    const sbg = gpu.group(surfaceLayout, [w.heightTex.createView(), pisteTex.createView()]), one = (t, l) => t.createView({ baseMipLevel: l, mipLevelCount: 1 });
    for (let y = 0; y < N; y += 512) { // banded so slow GPUs do not hit a watchdog
      const e = device.createCommandEncoder(), p = e.beginRenderPass({ colorAttachments: [w.normalTex, w.maskTex].map(t => ({ view: one(t, 0), loadOp: y ? 'load' : 'clear', storeOp: 'store' })) });
      p.setPipeline(ps); p.setBindGroup(0, sbg); p.setScissorRect(0, y, N, 512); p.draw(3); p.end(); queue.submit([e.finish()]);
    }
    { const e = device.createCommandEncoder(); for (const [t, pl] of [[w.normalTex, pn], [w.maskTex, pm]]) for (let l = 1; l < mips; l++) { const p = e.beginRenderPass({ colorAttachments: [{ view: one(t, l), loadOp: 'clear', storeOp: 'store' }] }); p.setPipeline(pl); p.setBindGroup(0, gpu.group(sL, [one(t, l - 1)])); p.draw(3); p.end(); } queue.submit([e.finish()]); }
    log('Planting trees', .88);
    w.tiles = gpu.buffer(TILES * TILES * 16, S.STORAGE | S.COPY_SRC, 'tiles'); w.trees = gpu.buffer(TILES * TILES * SLOTS * 8, S.STORAGE | S.COPY_SRC, 'trees');
    const pL = gpu.layout([{ visibility: 4, texture: { sampleType: 'unfilterable-float' } }, { visibility: 4, texture: {} }, { visibility: 4, buffer: { type: 'storage' } }, { visibility: 4, buffer: { type: 'storage' } }, { visibility: 4, texture: { sampleType: 'unfilterable-float' } }]);
    const pp = await gpu.compute(gpu.module(placeWGSL, 'place'), 'place', [pL]);
    const tr = gpu.buffer(TILES * TILES * 16, S.COPY_DST | S.MAP_READ), e = device.createCommandEncoder(), p = e.beginComputePass();
    p.setPipeline(pp); p.setBindGroup(0, gpu.group(pL, [w.heightTex.createView(), w.maskTex.createView(), w.tiles, w.trees, pisteTex.createView()])); p.dispatchWorkgroups(Math.ceil(TILES * TILES / 64)); p.end();
    e.copyBufferToBuffer(w.tiles, 0, tr, 0, tr.size); queue.submit([e.finish()]);
    pisteTex.destroy();
    await tr.mapAsync(1); const td = new Uint32Array(tr.getMappedRange()); w.treeCount = 0; w.tileTrees = new Uint16Array(td.length >> 2); for (let i = 2; i < td.length; i += 4) w.treeCount += w.tileTrees[i >> 2] = td[i]; tr.destroy();
    return w;
  }
  height(x, z) {
    const N = HRES, gx = clamp((x + WORLD / 2) / CELL, 0, N - 1.001), gz = clamp((z + WORLD / 2) / CELL, 0, N - 1.001), i = gx | 0, j = gz | 0, a = gx - i, b = gz - j, h = this.heights, k = j * N + i;
    return lerp(lerp(h[k], h[k + 1], a), lerp(h[k + N], h[k + N + 1], a), b);
  }
  normal(x, z, e = 2.5) { const a = this.height(x - e, z) - this.height(x + e, z), b = this.height(x, z - e) - this.height(x, z + e), l = Math.hypot(a, 2 * e, b); return [a / l, 2 * e / l, b / l]; }
}

/** Fits a descending profile along a spline and blends it into the heightfield with banked edges. */
function carve(w, cps, { keepTrack = false, R = 330, tilt = .018, soft = 60, stand = false, width = i => 16 + 24 * Math.exp(-(((i * 4 - 5350) / 760) ** 4)) + 5 * Math.sin(i * 4 / 310) + 3 * Math.sin(i * 4 / 127 + 2) } = {}) {
  const pts = [], n = cps.length, at = i => cps[clamp(i, 0, n - 1)];
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < 64; k++) { const t = k / 64, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]; pts.push([0, 1].map(q => .5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t))); }
  // Resample to even 4 m steps
  const P = [pts[0]]; let acc = 0; for (let i = 1; i < pts.length; i++) { let a = pts[i - 1], b = pts[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), t = 4 - acc; while (t <= l) { P.push([lerp(a[0], b[0], t / l), lerp(a[1], b[1], t / l)]); t += 4; } acc = l - (t - 4); }
  const M = P.length; let y = P.map(p => w.height(p[0], p[1]));
  const blur = (a, r) => { const o = new Array(M); for (let i = 0; i < M; i++) { let s = 0, c = 0; for (let k = -r; k <= r; k += 2) { const j = clamp(i + k, 0, M - 1), q = 1 - Math.abs(k) / (r + 1); s += a[j] * q; c += q; } o[i] = s / c; } return o; };
  y = blur(y, soft);
  // Monotone fit centred between the running minimum and maximum: descends without trenching
  const lo = [...y], hi = [...y]; for (let i = 1; i < M; i++) lo[i] = Math.min(lo[i], lo[i - 1]); for (let i = M - 2; i >= 0; i--) hi[i] = Math.max(hi[i], hi[i + 1]); y = blur(lo.map((v, i) => (v + hi[i]) / 2 + (M / 2 - i) * 4 * tilt), Math.min(50, soft));
  if (tilt) y = y.map((v, i) => v + Math.sin(i * 4 / 95) * 1.6 + Math.sin(i * 4 / 41) * .5);
  const track = keepTrack ? [] : null;
  const r = Math.ceil(R / CELL), half = new Float32Array(M);
  for (let i = 0; i < M; i++) half[i] = width(i);
  const tan = P.map((_, i) => { const a = P[Math.max(0, i - 3)], b = P[Math.min(M - 1, i + 3)], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
  const curv = blur(P.map((_, i) => { const a = tan[Math.max(0, i - 8)], b = tan[Math.min(M - 1, i + 8)]; return (a[0] * b[1] - a[1] * b[0]); }), 12);
  // Bin samples by affected row in course order. Only the main run needs
  // a persistent track for sculpting. Side trails reuse one row of scratch.
  const rows = new Array(HRES);
  for (let i = 0; i < M; i += 2) {
    const cx = Math.round((P[i][0] + WORLD / 2) / CELL), cz = Math.round((P[i][1] + WORLD / 2) / CELL);
    const sample = { i, left: Math.max(0, cx - r), right: Math.min(HRES - 1, cx + r) };
    for (let z = Math.max(0, cz - r); z <= Math.min(HRES - 1, cz + r); z++) (rows[z] ??= []).push(sample);
  }
  const dist = new Float32Array(HRES), closest = new Int32Array(HRES);
  const prior = w.pisteMask; w.pisteMask = prior ?? new Float32Array(HRES * HRES);
  for (let z = 0; z < HRES; z++) {
    if (!rows[z]) continue;
    dist.fill(1e9);
    let first = HRES, last = -1;
    const wz = z * CELL - WORLD / 2;
    for (const { i, left, right } of rows[z]) {
      first = Math.min(first, left); last = Math.max(last, right);
      const px = P[i][0], dz = wz - P[i][1], dz2 = dz * dz;
      for (let x = left; x <= right; x++) {
        const dx = x * CELL - WORLD / 2 - px, d2 = dx * dx + dz2;
        if (d2 < dist[x] * dist[x]) { dist[x] = Math.sqrt(d2); closest[x] = i; }
      }
    }
    // Store only each affected row span. Triples are distance, course
    // sample and lateral offset. Gaps keep the out-of-range sentinel.
    const values = track && new Float32Array((last - first + 1) * 3);
    if (values) track.push({ start: z * HRES + first, values });
    // Project onto the tangent only once, after the nearest sample is known.
    for (let x = first; x <= last; x++) {
      const d = dist[x];
      const offset = (x - first) * 3;
      if (values) values[offset] = d;
      if (d >= R) continue;
      const k = z * HRES + x, n = closest[x], dx = x * CELL - WORLD / 2 - P[n][0], dz = wz - P[n][1];
      const al = dx * tan[n][0] + dz * tan[n][1];
      // Match the float32 track precision even when no track is retained.
      const f = Math.fround(clamp(n + al / 4, 0, M - 1)), side = Math.fround(tan[n][0] * dz - tan[n][1] * dx);
      if (values) { values[offset + 1] = f; values[offset + 2] = side; }
      const glade = d > 40 ? -(1 - d / R) : 0;
      const i = f | 0, j = Math.min(M - 1, i + 1), q = f - i;
      const hw = lerp(half[i], half[j], q), py = lerp(y[i], y[j], q), cv = lerp(curv[i], curv[j], q);
      const s = clamp(side, -hw * 1.4, hw * 1.4), bank = -s * clamp(cv * .55, -.22, .22), dish = Math.pow(Math.max(0, d / hw - .55), 2) * 2.2;
      const t = clamp((d - hw) / (R - hw), 0, 1), b = Math.pow(1 - t * t * (3 - 2 * t), 1.25);
      const own = prior ? 1 - Math.max(0, prior[k]) : 1;
      w.heights[k] = lerp(w.heights[k], py + bank + Math.min(dish, 6), b * own);
      const was = prior ? prior[k] : 0;
      w.pisteMask[k] = d - hw < 5 ? 1 - clamp((d - hw + 4) / 9, 0, 1) : glade;
      if (prior) w.pisteMask[k] = was > 0 ? Math.max(was, w.pisteMask[k]) : w.pisteMask[k] > 0 ? w.pisteMask[k] : Math.min(was, w.pisteMask[k]);
      if (stand && was <= 0 && d > hw + 3) w.pisteMask[k] = -2 - (1 - smooth(hw + 18, 62, d));
    }
  }
  return { piste: { points: P.map((p, i) => [p[0], y[i], p[1]]), tan, half, step: 4, length: (M - 1) * 4 }, track };
}
