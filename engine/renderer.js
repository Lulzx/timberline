import { WORLD, HRES, CELL, TILES, SUN, BINS, NEAR_CAP, CHUNK_CAP, CLUSTER, MID } from './config.js';
import { V, mul4, viewFrom, perspInfRev, planesOf, rng, clamp, smooth } from './math.js';
import { buildTrees } from './treegen.js';
import { cullWGSL, argsWGSL, hzbWGSL, trackWGSL, TRACK } from './shaders/common.js';
import { depthWGSL, treeWGSL, bulbWGSL, terrainWGSL, actorWGSL, postWGSL } from './shaders/scene.js';

const NEARZ = .3, HDR = 'rgba16float';
const LR = V.norm(V.cross([0, 1, 0], SUN)), LU = V.cross(SUN, LR);
/** Cached shadow clipmap: each level redraws only when the camera has moved `slack` of its radius. */
const CASCADES = [{ r: 42, tgt: 3.4, slices: 1, slack: .12 }, { r: 170, tgt: 3.2, slices: 4, slack: .16 }, { r: 650, tgt: 5, slices: 10, slack: .21 }];

export class Renderer {
  /** ready: promise of { world, statics }. Shaders compile while the world is still being generated. */
  static async create(gpu, ready, opts = {}) { const r = new Renderer(); Object.assign(r, { gpu, frame: 0, lights: 0, stats: {}, opts: { budget: 11, lod: 4.2, adaptive: true, occlusion: true, taa: true, shutter: .32, freezeShadows: false, ...opts } }); r.lod = r.opts.lod; await r.#init(ready); return r; }

  async #init(ready) {
    ready.catch(() => {}); // still reported by the await below
    const { gpu } = this, { device } = gpu, S = GPUBufferUsage, T = GPUTextureUsage, VS = 1, FS = 2, CS = 4;
    const PATCH = this.patchSize = this.opts.mobile ? 32 : 48;
    const SH = this.shadowSize = this.opts.mobile ? 1024 : 2048;
    const trees = buildTrees(); this.clumps = gpu.bufferFrom(trees.clumps, S.STORAGE, 'clumps'); this.bounds = gpu.bufferFrom(trees.bounds, S.STORAGE, 'bounds');
    this.frameU = gpu.buffer(384, S.UNIFORM | S.COPY_DST); this.fd = new Float32Array(96);
    this.noise = makeNoise(gpu);
    this.samp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat', maxAnisotropy: this.opts.mobile ? 2 : 8 });
    this.clampS = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.cmp = device.createSampler({ compare: 'greater-equal', magFilter: 'linear', minFilter: 'linear' });
    this.shadowT = gpu.texture(SH, SH, 'depth32float', T.RENDER_ATTACHMENT | T.TEXTURE_BINDING, { layers: 4, label: 'shadow clipmap' });
    this.shadowW = gpu.texture(8192, 4096, 'depth16unorm', T.RENDER_ATTACHMENT | T.TEXTURE_BINDING, { label: 'world shadow' });
    this.trackT = gpu.texture(TRACK.size, TRACK.size, 'rg16float', T.COPY_DST | T.TEXTURE_BINDING, { label: 'board track' });
    this.track = { map: gpu.buffer(TRACK.size ** 2 * 4, S.STORAGE | S.COPY_SRC | S.COPY_DST, 'board track'), b: gpu.buffer(64 * TRACK.batch, S.STORAGE | S.COPY_DST), boxes: [0, 1, 2].map(() => gpu.buffer(16, S.UNIFORM | S.COPY_DST)), data: new Float32Array(16 * TRACK.batch), at: null, done: 0 };
    this.casc = CASCADES.map(() => null); this.layer = [0, 1, 2]; this.spare = 3; this.job = null;
    // --- layouts
    const st = (v, w) => ({ visibility: v, buffer: { type: w ? 'storage' : 'read-only-storage' } }), un = v => ({ visibility: v, buffer: {} }), tex = (v, sampleType = 'float', viewDimension = '2d') => ({ visibility: v, texture: { sampleType, viewDimension } });
    const L = this.L = {
      frame: gpu.layout([un(VS | FS), tex(VS, 'unfilterable-float'), tex(FS), tex(VS | FS), tex(VS | FS), { visibility: VS | FS, sampler: {} }, { visibility: VS | FS, sampler: { type: 'comparison' } }, tex(VS | FS, 'depth', '2d-array'), tex(VS | FS, 'depth'), tex(FS)], 'frame'),
      empty: gpu.layout([]), tree: gpu.layout([un(VS), st(VS), st(VS), st(VS), st(VS), st(VS), st(VS)], 'tree'),
      cull: gpu.layout([un(CS), st(CS), st(CS), st(CS, 1), st(CS, 1), st(CS, 1), st(CS, 1), st(CS), tex(CS, 'unfilterable-float')], 'cull'), args: gpu.layout([st(CS), st(CS, 1)]),
      hz0: gpu.layout([tex(CS, 'depth'), { visibility: CS, storageTexture: { format: 'r32float' } }]), hz1: gpu.layout([tex(CS, 'unfilterable-float'), { visibility: CS, storageTexture: { format: 'r32float' } }]),
      track: gpu.layout([un(CS), st(CS), st(CS, 1)]), post: gpu.layout([un(FS | VS), tex(FS), tex(FS), tex(FS, 'depth'), { visibility: FS, sampler: {} }]) };
    this.emptyBG = gpu.group(L.empty, []);
    // --- pipelines
    const pl = (...b) => device.createPipelineLayout({ bindGroupLayouts: b });
    const mod = { cull: gpu.module(cullWGSL, 'cull'), args: gpu.module(argsWGSL, 'args'), hzb: gpu.module(hzbWGSL, 'hzb'), depth: gpu.module(depthWGSL, 'depth'), tree: gpu.module(treeWGSL, 'tree'), bulb: gpu.module(bulbWGSL, 'bulb'), terr: gpu.module(terrainWGSL, 'terrain'), act: gpu.module(actorWGSL, 'actor'), post: gpu.module(postWGSL, 'post') };
    const rp = d => device.createRenderPipelineAsync(d), ds = (o = {}) => ({ format: 'depth32float', depthCompare: 'greater', depthWriteEnabled: true, ...o });
    const con = b => ({ BIN: b, VPC: b === 0 ? 6 : 4 }), P = this.P = {}; const jobs = [], set = (k, p) => jobs.push(p.then(v => P[k] = v));
    for (const e of ['cullTiles', 'cullTrees', 'cullNear']) set(e, gpu.compute(mod.cull, e, [L.cull])); for (const e of ['argsTrees', 'argsNear', 'argsDraw']) set(e, gpu.compute(mod.args, e, [L.args]));
    set('hzbFirst', gpu.compute(mod.hzb, 'hzbFirst', [L.hz0])); set('hzbNext', gpu.compute(mod.hzb, 'hzbNext', [L.hz1]));
    for (let b = 0; b < 7; b++) { const far = b > 4;
      set('tree' + b, rp({ layout: pl(L.frame, L.tree), vertex: { module: mod.tree, entryPoint: far ? 'vFar' : 'vMesh', constants: { ...con(b), VSH: b > 0 ? 1 : 0 } }, fragment: { module: mod.tree, entryPoint: far ? 'fFar' : 'fMesh', constants: far ? {} : { VSH: b > 0 ? 1 : 0 }, targets: [{ format: HDR }] }, primitive: { cullMode: 'none' }, depthStencil: ds() }));
      for (const [k, format] of [['dep', 'depth32float'], ['wdep', 'depth16unorm']]) set(k + b, rp({ layout: pl(L.empty, L.tree), vertex: { module: mod.depth, entryPoint: far ? 'dFar' : 'dMesh', constants: con(b) }, depthStencil: ds({ format }) })); }
    set('terrain', rp({ layout: pl(L.frame), vertex: { module: mod.terr, entryPoint: 'vs', constants: { PATCH }, buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }, { arrayStride: 16, stepMode: 'instance', attributes: [{ shaderLocation: 1, offset: 0, format: 'float32x4' }] }] }, fragment: { module: mod.terr, entryPoint: 'fs', targets: [{ format: HDR }] }, primitive: { cullMode: 'back', frontFace: 'cw' }, depthStencil: ds() }));
    set('sky', rp({ layout: pl(L.frame), vertex: { module: mod.terr, entryPoint: 'vsky' }, fragment: { module: mod.terr, entryPoint: 'fsky', targets: [{ format: HDR }] }, depthStencil: ds({ depthCompare: 'equal', depthWriteEnabled: false }) }));
    const actV = [{ arrayStride: 40, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }, { shaderLocation: 2, offset: 24, format: 'float32x4' }] }];
    const blend = { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } };
    set('prop', rp({ layout: pl(L.frame), vertex: { module: mod.act, entryPoint: 'vAct', buffers: actV }, fragment: { module: mod.act, entryPoint: 'fProp', targets: [{ format: HDR }] }, depthStencil: ds() }));
    for (const [k, format] of [['depP', 'depth32float'], ['wdepP', 'depth16unorm']]) set(k, rp({ layout: pl(L.empty, L.tree), vertex: { module: mod.depth, entryPoint: 'dProp', buffers: [{ arrayStride: 40, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] }, depthStencil: ds({ format }) }));
    set('actor', rp({ layout: pl(L.frame), vertex: { module: mod.act, entryPoint: 'vAct', buffers: actV }, fragment: { module: mod.act, entryPoint: 'fAct', targets: [{ format: HDR }] }, depthStencil: ds() }));
    set('trail', rp({ layout: pl(L.frame), vertex: { module: mod.act, entryPoint: 'vAct', buffers: actV }, fragment: { module: mod.act, entryPoint: 'fTrail', targets: [{ format: HDR, blend }] }, depthStencil: ds({ depthWriteEnabled: false }) }));
    set('puff', rp({ layout: pl(L.frame), vertex: { module: mod.act, entryPoint: 'vPuff', buffers: [{ arrayStride: 20, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32' }] }] }, fragment: { module: mod.act, entryPoint: 'fPuff', targets: [{ format: HDR, blend }] }, primitive: { topology: 'triangle-strip' }, depthStencil: ds({ depthWriteEnabled: false }) }));
    const press = gpu.module(trackWGSL, 'track'); for (const e of ['press', 'wipe']) set(e, gpu.compute(press, e, [L.track]));
    this.trackBG = this.track.boxes.map(u => gpu.group(L.track, [u, this.track.b, this.track.map]));
    const add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } };
    // Bulbs are not needed for the first frame. The lights wait for them.
    const bulbs = []; for (let b = 0; b < 5; b++) bulbs.push(() => rp({ layout: pl(L.frame, L.tree), vertex: { module: mod.bulb, entryPoint: 'vBulb', constants: { BIN: b } }, fragment: { module: mod.bulb, entryPoint: 'fBulb', targets: [{ format: HDR, blend: add }] }, depthStencil: ds({ depthWriteEnabled: false }) }).then(v => P['bulb' + b] = v));
    // Bloom is nonnegative and has no stored alpha. Blend using the shader's source alpha.
    this.bloomFormat = device.features.has('rg11b10ufloat-renderable') ? 'rg11b10ufloat' : HDR;
    const post = (entryPoint, format, blend) => rp({ layout: pl(L.post), vertex: { module: mod.post, entryPoint: 'vs' }, fragment: { module: mod.post, entryPoint, targets: [{ format, blend }] } });
    set('taa', post('taa', HDR)); set('down', post('down', this.bloomFormat)); set('up', post('upb', this.bloomFormat, { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: {} })); set('final', post('final_', gpu.format));
    let done = 0; for (const j of jobs) j.then(() => this.opts.progress?.(++done / jobs.length), () => {});
    const [{ world, statics }] = await Promise.all([ready, ...jobs]); this.world = world;
    Promise.all(bulbs.map(f => f())).then(() => this.bulbsReady = true, e => console.error(e));
    this.frameBG = gpu.group(L.frame, [this.frameU, world.heightTex.createView(), world.normalTex.createView(), world.maskTex.createView(), this.noise.createView(), this.samp, this.cmp, this.shadowT.createView(), this.shadowW.createView(), this.trackT.createView()]);
    // --- geometry
    const pat = (n, vpc, tris) => { const o = new Uint16Array(n * tris.length); for (let i = 0; i < n; i++) tris.forEach((t, k) => o[i * tris.length + k] = i * vpc + t); return gpu.bufferFrom(o, S.INDEX); };
    const c4 = pat(CLUSTER, 6, [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4]), c2 = pat(MID, 4, [0, 1, 2, 1, 3, 2]); this.ib = [c4, c2, c2, c2, c2, pat(32, 7, [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6]), pat(64, 3, [0, 1, 2])];
    const g = new Float32Array((PATCH + 1) ** 2 * 2), gi = new Uint16Array(PATCH * PATCH * 6 * 1.25); let q = 0; for (let z = 0; z <= PATCH; z++) for (let x = 0; x <= PATCH; x++) g.set([x, z], (z * (PATCH + 1) + x) * 2);
    // Full grid followed by its parent triangulation on the same vertices.
    for (const stride of [1, 2]) {
      for (let z = 0; z < PATCH; z += stride) for (let x = 0; x < PATCH; x += stride) {
        const a = z * (PATCH + 1) + x, b = a + stride * (PATCH + 1);
        gi.set([a, a + stride, b, a + stride, b + stride, b], q);
        q += 6;
      }
    }
    this.grid = gpu.bufferFrom(g, S.VERTEX); this.gridI = gpu.bufferFrom(gi, S.INDEX); this.patches = gpu.buffer(512 * 16, S.VERTEX | S.COPY_DST);
    this.fixed = {}; for (const k of ['props', 'tracks']) if (statics?.[k]?.length) this.fixed[k] = { b: gpu.bufferFrom(statics[k], S.VERTEX, k), n: statics[k].length / 10 };
    this.dyn = { actor: dynBuf(gpu, 40 * 12000), trail: dynBuf(gpu, 40 * 6000), puff: dynBuf(gpu, 20 * 3600) };
    // --- per-view GPU lists
    this.dummyHZB = gpu.texture(1, 1, 'r32float', T.TEXTURE_BINDING); this.main = this.#viewSet(); this.shadow = this.#viewSet();
    this.shadow.cullBG = this.#cullBG(this.shadow, this.dummyHZB.createView());
    this.statPool = []; for (let i = 0; i < 3; i++) this.statPool.push(gpu.buffer(64, S.COPY_DST | S.MAP_READ));
    this.#worldShadow();
  }
  #viewSet() {
    const { gpu, world } = this, S = GPUBufferUsage, s = { u: gpu.buffer(304, S.UNIFORM | S.COPY_DST), ud: new ArrayBuffer(304), chunks: gpu.buffer(CHUNK_CAP * 4, S.STORAGE), cnt: gpu.buffer(64, S.STORAGE | S.COPY_DST | S.COPY_SRC), list: gpu.buffer(BINS.total * 4, S.STORAGE), near: gpu.buffer(NEAR_CAP * 4, S.STORAGE), args: gpu.buffer(63 * 4, S.STORAGE | S.INDIRECT) };
    s.treeBG = gpu.group(this.L.tree, [s.u, world.trees, this.clumps, s.list, s.cnt, this.bounds, s.near]); s.argsBG = gpu.group(this.L.args, [s.cnt, s.args]); return s;
  }
  #cullBG(s, hz) { return this.gpu.group(this.L.cull, [s.u, this.world.tiles, this.world.trees, s.chunks, s.cnt, s.list, s.near, this.bounds, hz]); }
  #writeView(s, o) {
    s.tileGroups = Math.ceil((o.tiles ? o.tiles[1] - o.tiles[0] : TILES * TILES) / 64);
    const f = new Float32Array(s.ud), u = new Uint32Array(s.ud); f.set(o.vp, 0); f.set(o.prevVp ?? o.vp, 16); o.planes.forEach((p, i) => f.set(p, 32 + i * 4)); f.set([...o.eye, o.ortho ? 1 : 0], 48); f.set([...o.right, 0], 52); f.set([...o.up, 0], 56); f.set([...o.fwd, 0], 60);
    f.set([o.focal, o.tgt, o.occ ? 1 : 0, NEARZ], 64); u.set([o.tiles?.[0] ?? 0, o.tiles?.[1] ?? TILES * TILES, 0, 0], 68); f.set([this.hz?.w ?? 1, this.hz?.h ?? 1, o.scale ?? 1, (this.opts.mobile || this.lite) && !o.ortho ? 1 : 0], 72); this.gpu.queue.writeBuffer(s.u, 0, s.ud);
  }
  #cull(enc, s, name) {
    enc.clearBuffer(s.cnt); const p = enc.beginComputePass({ timestampWrites: this.gpu.timer.pass(name) }), run = (k, bg, ind, off) => { p.setPipeline(this.P[k]); p.setBindGroup(0, bg); ind ? p.dispatchWorkgroupsIndirect(ind, off) : p.dispatchWorkgroups(k === 'cullTiles' ? s.tileGroups : 1); };
    run('cullTiles', s.cullBG); run('argsTrees', s.argsBG); run('cullTrees', s.cullBG, s.args, 0); run('argsNear', s.argsBG); run('cullNear', s.cullBG, s.args, 16); run('argsDraw', s.argsBG); p.end();
  }
  #drawTrees(p, s, prefix) { p.setBindGroup(1, s.treeBG); for (let b = 0; b < 7; b++) { p.setPipeline(this.P[prefix + b]); p.setIndexBuffer(this.ib[b], 'uint16'); p.drawIndexedIndirect(s.args, 32 + b * 20); } }
  #drawProps(p, pipe) { const f = this.fixed.props; if (f) { p.setPipeline(this.P[pipe]); p.setVertexBuffer(0, f.b); p.draw(f.n); } }
  #orthoView(cx, cy, r, ry, tgt, px) {
    const S = SUN, m = new Float32Array([LR[0] / r, LU[0] / ry, S[0] / 20000, 0, LR[1] / r, LU[1] / ry, S[1] / 20000, 0, LR[2] / r, LU[2] / ry, S[2] / 20000, 0, -cx / r, -cy / ry, .5, 1]);
    return { vp: m, planes: planesOf(m), eye: V.mul(S, 9000), ortho: true, right: LR, up: LU, fwd: V.mul(S, -1), focal: px, tgt };
  }
  /** All trees, once, at ~1.7 m/texel: shadows for everything past the clipmap. */
  #worldShadow() {
    const { device, queue } = this.gpu, r = 7100, ry = 3550, cx = 0, cy = 700, step = TILES * 10; this.worldCasc = [cx, cy, r, ry / r];
    for (let t = 0; t < TILES * TILES; t += step) {
      this.#writeView(this.shadow, { ...this.#orthoView(cx, cy, r, ry, 40, .58), tiles: [t, t + step] }); const e = device.createCommandEncoder(); this.#cull(e, this.shadow, 'x');
      const p = e.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: this.shadowW.createView(), depthLoadOp: t ? 'load' : 'clear', depthClearValue: 0, depthStoreOp: 'store' } }); p.setBindGroup(0, this.emptyBG); this.#drawTrees(p, this.shadow, 'wdep'); if (!t) this.#drawProps(p, 'wdepP'); p.end(); queue.submit([e.finish()]);
    }
  }
  #updateCascades(cam) {
    // Static casters remain valid throughout a cached map. Relax recentering
    // aloft, where more of the screen is covered by the wider cascades.
    const altitude = cam.eye[1] - this.world.height(cam.eye[0], cam.eye[2]);
    const extra = clamp((altitude - 60) / 160, 0, 1) * .08;
    const h = V.norm([cam.fwd[0], 0, cam.fwd[2]]);
    const want = CASCADES.map((c, i) => { const g = [cam.eye[0] + h[0] * c.r * .62, 0, cam.eye[2] + h[2] * c.r * .62]; g[1] = this.world.height(g[0], g[2]); const tx = 2 * c.r / this.shadowSize, a = Math.round(V.dot(g, LR) / tx) * tx, b = Math.round(V.dot(g, LU) / tx) * tx, o = this.casc[i]; return { a, b, z: g[2], err: o ? Math.max(Math.abs(a - o[0]) / c.r, Math.abs(b - o[1]) / (c.r * .4)) : 9 }; });
    // One redraw at a time, spread over `slices` frames into a spare layer, then swapped in. Camera cuts redraw at once.
    let n = 0; const cut = want.some(w => w.err > .75);
    if (cut) { this.job = null; want.forEach((w, i) => { if (w.err > .75) { this.#startCascade(i, w); while (this.job) { this.#sliceCascade(); n++; } } }); }
    else { if (!this.job) { const d = want.map((w, i) => ({ w, i })).filter(d => d.w.err > CASCADES[d.i].slack + extra).sort((x, y) => y.w.err - x.w.err)[0]; if (d) this.#startCascade(d.i, d.w); } if (this.job) { this.#sliceCascade(); n = 1; } }
    this.stats.shadowSlices = n;
  }
  #startCascade(i, w) {
    const c = CASCADES[i], reach = c.r * 1.75 + 80, row = z => clamp(Math.floor((z + WORLD / 2) / 64), 0, TILES), a = row(w.z - reach), b = row(w.z + reach) + 1;
    this.job = { i, c, w, view: this.#orthoView(w.a, w.b, c.r, c.r * .4, c.tgt, this.shadowSize / (2 * c.r)), a, b: Math.min(b, TILES), k: 0 };
  }
  #sliceCascade() {
    const J = this.job, { i, c, w } = J, r = k => J.a + Math.round((J.b - J.a) * k / c.slices);
    this.#writeView(this.shadow, { ...J.view, tiles: [r(J.k) * TILES, r(J.k + 1) * TILES] }); const enc = this.gpu.device.createCommandEncoder(); this.#cull(enc, this.shadow, 'shadow');
    const p = enc.beginRenderPass({ colorAttachments: [], timestampWrites: this.gpu.timer.pass('shadow'), depthStencilAttachment: { view: this.shadowT.createView({ dimension: '2d', baseArrayLayer: this.spare, arrayLayerCount: 1 }), depthLoadOp: J.k ? 'load' : 'clear', depthClearValue: 0, depthStoreOp: 'store' } }); p.setBindGroup(0, this.emptyBG); this.#drawTrees(p, this.shadow, 'dep'); if (!J.k) this.#drawProps(p, 'depP'); p.end(); this.gpu.queue.submit([enc.finish()]);
    if (++J.k === c.slices) { this.casc[i] = [w.a, w.b, c.r, .4]; [this.layer[i], this.spare] = [this.spare, this.layer[i]]; this.job = null; }
  }
  resize(w, h) {
    if (this.w === w && this.h === h) return; const { gpu, L } = this, T = GPUTextureUsage; this.w = w; this.h = h; this.targets?.forEach(t => t.destroy());
    const rt = (w, h, f = HDR) => gpu.texture(w, h, f, T.RENDER_ATTACHMENT | T.TEXTURE_BINDING); this.color = rt(w, h); this.depth = rt(w, h, 'depth32float'); this.hist = [rt(w, h), rt(w, h)];
    this.bloom = []; for (let i = 0, a = w >> 2, b = h >> 2; i < 5; i++, a >>= 1, b >>= 1) this.bloom.push(rt(Math.max(1, a), Math.max(1, b), this.bloomFormat));
    const hw = 2 ** Math.floor(Math.log2(w)), hh = 2 ** Math.floor(Math.log2(h)), n = Math.log2(Math.max(hw, hh)) + 1; this.hz = { w: hw, h: hh, n, t: gpu.texture(hw, hh, 'r32float', T.STORAGE_BINDING | T.TEXTURE_BINDING, { mips: n }) };
    const mv = l => this.hz.t.createView({ baseMipLevel: l, mipLevelCount: 1 }), dv = this.depth.createView(); this.hzBG = []; for (let l = 0; l < n; l++) this.hzBG.push(l ? gpu.group(L.hz1, [mv(l - 1), mv(l)]) : gpu.group(L.hz0, [dv, mv(0)]));
    this.main.cullBG = this.#cullBG(this.main, this.hz.t.createView());
    const pg = (a, b) => gpu.group(L.post, [this.frameU, a.createView(), b.createView(), dv, this.clampS]); this.pgTAA = [pg(this.color, this.hist[1]), pg(this.color, this.hist[0])]; this.pgFinal = this.hist.map(x => pg(x, this.bloom[0]));
    this.pgDown = [this.hist.map(x => pg(x, this.noise)), ...this.bloom.slice(0, -1).map(x => pg(x, this.noise))]; this.pgUp = this.bloom.map(x => pg(x, this.noise));
    this.targets = [this.color, this.depth, ...this.hist, ...this.bloom, this.hz.t]; this.valid = false;
  }
  // The morphed heights are convex combinations of samples in this patch.
  // Cache their range so the frustum can reject whole patches above/below view.
  patchBounds = new Map();
  #patchBounds(x, z, step) {
    const PATCH = this.patchSize;
    const key = `${step}/${x}/${z}`;
    let bounds = this.patchBounds.get(key);
    if (bounds) return bounds;
    const startX = (x + WORLD / 2) / CELL, startZ = (z + WORLD / 2) / CELL;
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j <= PATCH; j++) {
      const row = clamp(startZ + j * step / CELL, 0, HRES - 1) * HRES;
      for (let i = 0; i <= PATCH; i++) {
        const y = this.world.heights[row + clamp(startX + i * step / CELL, 0, HRES - 1)];
        lo = Math.min(lo, y); hi = Math.max(hi, y);
      }
    }
    bounds = { center: [x + PATCH * step / 2, (lo + hi) / 2, z + PATCH * step / 2], halfHeight: (hi - lo) / 2 + 1 };
    this.patchBounds.set(key, bounds);
    return bounds;
  }
  #terrainPatches(cam, planes) {
    const PATCH = this.patchSize;
    const out = [], coarse = [], e = cam.eye, HALF = WORLD / 2; let inner = null;
    for (let l = 0; l < 5; l++) { const s = CELL * 2 ** l, ps = PATCH * s, cx = l === 4 ? 0 : Math.round(e[0] / (2 * ps)) * 2 * ps, cz = l === 4 ? 0 : Math.round(e[2] / (2 * ps)) * 2 * ps;
      // The outer ring must reach both world edges even from a corner.
      const radius = l === 4 ? Math.ceil(HALF / ps) : 4;
      for (let j = -radius; j < radius; j++) for (let i = -radius; i < radius; i++) { const x = cx + i * ps, z = cz + j * ps; if (x >= HALF || z >= HALF || x + ps <= -HALF || z + ps <= -HALF) continue; if (inner && x >= inner[0] - 1 && x + ps <= inner[2] + 1 && z >= inner[1] - 1 && z + ps <= inner[3] + 1) continue;
        const { center: c, halfHeight } = this.#patchBounds(x, z, s), h = ps / 2 + 2; if (planes.some(p => V.dot(p, c) + p[3] < -(h * (Math.abs(p[0]) + Math.abs(p[2])) + halfHeight * Math.abs(p[1])))) continue;
        // Beyond the shader's morph band every odd vertex already lies on
        // a parent triangle. Use its three corners directly, even at ring edges.
        const nearest = Math.max(Math.abs(c[0] - e[0]), Math.abs(c[2] - e[2])) - ps / 2;
        if (l < 4 && nearest >= 3 * ps) coarse.push(x, z, s, 0);
        else out.push(x, z, s, l < 4 ? 1 : 0);
      }
      inner = [cx - 4 * ps, cz - 4 * ps, cx + 4 * ps, cz + 4 * ps]; }
    const fineCount = out.length / 4, coarseCount = coarse.length / 4;
    const tris = (fineCount + coarseCount / 4) * PATCH * PATCH * 2;
    return { vertices: new Float32Array(out.concat(coarse)), fineCount, coarseCount, tris };
  }
  /** Overwrites part of the props' vertices, for things that move when hit. */
  moveProps(offset, floats) { this.gpu.queue.writeBuffer(this.fixed.props.b, offset * 4, floats); }
  /** Lists what the track map needs this frame: strips to clear as the window moves, and the box round any new slices. */
  #trackJobs({ stamps, stampBase = 0, rider }) {
    const t = this.track, N = TRACK.size, px = TRACK.half * 2 / N, step = 64, jobs = []; if (!stamps || !rider) return jobs;
    const c = [rider[0], rider[2]].map(v => Math.round(v / px / step) * step), end = stampBase + stamps.length, o = t.cell;
    if (!o || c.some((v, k) => Math.abs(v - o[k]) >= N / 2)) { t.done = Math.max(t.done, end - 1); jobs.push({ clear: true }); }
    else for (const k of [0, 1]) if (c[k] !== o[k]) {
      const lo = Math.min(c[k], o[k]) + (c[k] > o[k] ? N / 2 : -N / 2), at = [c[0] - N / 2, c[1] - N / 2], size = [N, N]; at[k] = lo; size[k] = Math.abs(c[k] - o[k]); jobs.push({ pipe: 'wipe', at, size, n: 0 });
    }
    t.cell = c; t.at = c.map(v => v * px); let n = 0, x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; const d = t.data;
    for (let i = Math.max(1, t.done - stampBase, stamps.length - TRACK.batch); i < stamps.length; i++) {
      const b = stamps[i], a = stamps[i - 1]; if (!b.join || Math.max(Math.abs(b.x - t.at[0]), Math.abs(b.z - t.at[1])) > TRACK.half - 2) continue;
      d.set([a.x, a.z, a.rx, a.rz, b.x, b.z, b.rx, b.rz, a.w, b.w, b.depth, b.berm, b.side, 0, 0, 0], n++ * 16);
      const r = Math.max(a.w, b.w) + .95; x0 = Math.min(x0, a.x - r, b.x - r); x1 = Math.max(x1, a.x + r, b.x + r); z0 = Math.min(z0, a.z - r, b.z - r); z1 = Math.max(z1, a.z + r, b.z + r);
    }
    t.done = end; if (n) { const at = [x0, z0].map(v => Math.floor(v / px / 8) * 8), size = [x1, z1].map((v, k) => Math.min(N, Math.ceil((v / px - at[k]) / 8) * 8)); this.gpu.queue.writeBuffer(t.b, 0, d, 0, n * 16); jobs.push({ pipe: 'press', at, size, n }); }
    return jobs;
  }
  /** Runs those jobs, then copies only the texels they touched into the texture. */
  #pressTrack(enc, jobs) {
    const t = this.track, N = TRACK.size, copy = (x, y, w, h) => enc.copyBufferToTexture({ buffer: t.map, offset: (y * N + x) * 4, bytesPerRow: N * 4 }, { texture: this.trackT, origin: [x, y] }, [w, h]);
    // A box that crosses the edge of the map carries on at the opposite side
    const split = (v, n) => { const a = ((v % N) + N) % N, m = Math.min(n, N - a); return m < n ? [[a, m], [0, n - m]] : [[a, n]]; };
    if (jobs[0].clear) enc.clearBuffer(t.map);
    const work = jobs.filter(j => j.pipe); if (work.length) { const p = enc.beginComputePass(); work.forEach((j, i) => { this.gpu.queue.writeBuffer(t.boxes[i], 0, new Int32Array([...j.at, j.n, 0])); p.setPipeline(this.P[j.pipe]); p.setBindGroup(0, this.trackBG[i]); p.dispatchWorkgroups(j.size[0] / 8, j.size[1] / 8); }); p.end(); }
    if (jobs[0].clear) copy(0, 0, N, N); else for (const j of work) for (const [x, w] of split(j.at[0], j.size[0])) for (const [y, h] of split(j.at[1], j.size[1])) copy(x, y, w, h);
  }
  /** Set `lights` from 0 (off) to 1 (every tree lit). cam: { eye, fwd, up, fov }. dyn: optional { actor, trail, puff } vertex arrays; rider: [x,y,z,on]. */
  render(cam, dyn = {}) {
    const PATCH = this.patchSize;
    const { gpu, P } = this, { device, queue } = gpu, W = this.w, H = this.h, o = this.opts, asp = W / H; gpu.timer.begin();
    const right = V.norm(V.cross(cam.fwd, cam.up ?? [0, 1, 0])), up = V.cross(right, cam.fwd), view = viewFrom(cam.eye, right, up, cam.fwd), f = 1 / Math.tan(cam.fov / 2);
    if (cam.cut) this.valid = false; const i = this.frame % 16 + 1, hal = (i, b) => { let r = 0, k = 1; while (i) { k /= b; r += k * (i % b); i = i / b | 0; } return r - .5; }, jx = o.taa ? hal(i, 2) : 0, jy = o.taa ? hal(i, 3) : 0;
    const vpN = mul4(perspInfRev(cam.fov, asp, NEARZ), view), vp = mul4(perspInfRev(cam.fov, asp, NEARZ, jx * 2 / W, jy * 2 / H), view), prev = this.valid ? this.prevVp : vpN, planes = planesOf(vpN);
    this.#updateCascades({ ...cam, right });
    const fd = this.fd, r0 = V.mul(right, asp / f), u0 = V.mul(up, 1 / f); fd.set(vp, 0); fd.set(prev, 16); fd.set([...cam.eye, this.layer[0]], 32); fd.set([...r0, 0], 36); fd.set([...u0, 0], 40); fd.set([...cam.fwd, 0], 44); fd.set([W, H, 1 / W, 1 / H], 48); fd.set([cam.time ?? 0, this.frame, NEARZ, this.valid ? 1 : 0], 52);
    this.casc.forEach((c, i) => fd.set(c, 56 + i * 4)); fd.set(this.worldCasc, 68); fd.set([...LR, this.layer[1]], 72); fd.set([...LU, this.layer[2]], 76); fd.set(dyn.rider ?? [0, 0, 0, 0], 80); fd.set([o.shutter * (cam.shutterScale ?? 1), W * .04, jx, -jy], 84); fd[88] = this.lights > 0 ? 10 * 2000 ** this.lights : 0; fd[89] = smooth(0, 1, this.lights); const fresh = this.#trackJobs(dyn); fd.set(this.track.at ? [...this.track.at, TRACK.half, 1] : [0, 0, 1, 0], 92); queue.writeBuffer(this.frameU, 0, fd);
    // Mobile silhouettes and branches need a minimum size in actual pixels.
    // Otherwise scaling both focal length and LOD target cancels out at 540p.
    const scale = Math.max(H / 1080, o.mobile ? .85 / Math.min(asp, 1) : 0);
    this.#writeView(this.main, { vp, prevVp: this.valid ? this.prevDepthVp : vp, planes, eye: cam.eye, right, up, fwd: cam.fwd, focal: f * H / 2, scale, tgt: this.lod * scale, occ: o.occlusion && this.valid && this.hasDepth });
    const tp = this.#terrainPatches(cam, planes); queue.writeBuffer(this.patches, 0, tp.vertices); const nd = {}; for (const k in this.dyn) { const a = dyn[k]; nd[k] = a?.length ? Math.min(a.byteLength, this.dyn[k].size) : 0; if (nd[k]) queue.writeBuffer(this.dyn[k], 0, a.buffer, a.byteOffset, nd[k]); }
    const enc = device.createCommandEncoder(), tw = n => gpu.timer.pass(n); if (fresh.length) this.#pressTrack(enc, fresh); this.#cull(enc, this.main, 'cull');
    { const p = enc.beginRenderPass({ timestampWrites: tw('scene'), colorAttachments: [{ view: this.color.createView(), loadOp: 'clear', clearValue: [0, 0, 0, 1], storeOp: 'store' }], depthStencilAttachment: { view: this.depth.createView(), depthLoadOp: 'clear', depthClearValue: 0, depthStoreOp: 'store' } });
      p.setBindGroup(0, this.frameBG); this.#drawTrees(p, this.main, 'tree'); this.#drawProps(p, 'prop');
      if (nd.actor) { p.setPipeline(P.actor); p.setVertexBuffer(0, this.dyn.actor); p.draw(nd.actor / 40); }
      p.setPipeline(P.terrain); p.setVertexBuffer(0, this.grid); p.setVertexBuffer(1, this.patches); p.setIndexBuffer(this.gridI, 'uint16'); const indices = PATCH * PATCH * 6;
      p.drawIndexed(indices, tp.fineCount);
      if (tp.coarseCount) p.drawIndexed(indices / 4, tp.coarseCount, indices, 0, tp.fineCount);
      p.setPipeline(P.sky); p.draw(3);
      if (this.fixed.tracks) { p.setPipeline(P.trail); p.setVertexBuffer(0, this.fixed.tracks.b); p.draw(this.fixed.tracks.n); }
      if (nd.trail) { p.setPipeline(P.trail); p.setVertexBuffer(0, this.dyn.trail); p.draw(nd.trail / 40); } if (nd.puff) { p.setPipeline(P.puff); p.setVertexBuffer(0, this.dyn.puff); p.draw(4, nd.puff / 20); }
      if (this.lights > 0 && this.bulbsReady) { p.setBindGroup(1, this.main.treeBG); for (let b = 0; b < 5; b++) { p.setPipeline(P['bulb' + b]); p.drawIndirect(this.main.args, 172 + b * 16); } } p.end(); }
    if (o.occlusion) { const p = enc.beginComputePass({ timestampWrites: tw('hzb') }); for (let l = 0; l < this.hz.n; l++) { p.setPipeline(l ? P.hzbNext : P.hzbFirst); p.setBindGroup(0, this.hzBG[l]); p.dispatchWorkgroups(Math.ceil(Math.max(1, this.hz.w >> l) / 8), Math.ceil(Math.max(1, this.hz.h >> l) / 8)); } p.end(); }
    const k = this.frame & 1, full = (timestampWrites, pipe, bg, target, load) => { const p = enc.beginRenderPass({ timestampWrites, colorAttachments: [{ view: target.createView(), loadOp: load ? 'load' : 'clear', storeOp: 'store' }] }); p.setPipeline(pipe); p.setBindGroup(0, bg); p.draw(3); p.end(); };
    full(tw('taa'), P.taa, this.pgTAA[k], this.hist[k]);
    const [startBloom, endBloom] = gpu.timer.span('bloom');
    this.bloom.forEach((b, i) => full(i === 0 ? startBloom : undefined, P.down, i ? this.pgDown[i] : this.pgDown[0][k], b));
    for (let i = 3; i >= 0; i--) full(i === 0 ? endBloom : undefined, P.up, this.pgUp[i + 1], this.bloom[i], true);
    full(tw('final'), P.final, this.pgFinal[k], gpu.ctx.getCurrentTexture());
    const sb = this.statPool.pop(); if (sb) enc.copyBufferToBuffer(this.main.cnt, 0, sb, 0, 64); gpu.timer.resolve(enc); queue.submit([enc.finish()]);
    // Count near trees once, skipping bin 0 which counts their branch clusters.
    // The GPU result arrives asynchronously, possibly after a resize or LOD change.
    const onGpu = this.onGpu, frame = this.frame, lod = this.lod, slices = this.stats.shadowSlices;
    gpu.timer.read((ms, passes) => {
      onGpu?.(ms, { frame, lod, width: W, height: H, slices, terrainTris: tp.tris, passes });
      this.#budget(ms, W);
    });
    // Without timestamp queries, time the queue instead: the wait from submission to completion, one frame at a time.
    if (!gpu.timer.on && !this.waiting) { this.waiting = true; const t0 = performance.now(); queue.onSubmittedWorkDone().then(() => { this.waiting = false; this.#budget(performance.now() - t0, W); }); }
    if (sb) sb.mapAsync(1).then(() => { const c = new Uint32Array(sb.getMappedRange().slice(0)); sb.unmap(); this.statPool.push(sb); const bins = BINS.map((b, i) => Math.min(c[2 + i], b.cap)); Object.assign(this.stats, { visible: c.subarray(3, 9).reduce((sum, n) => sum + n, c[1]), occluded: c[10], near: c[1], bins, overflow: BINS.some((b, i) => c[2 + i] > b.cap) || c[1] > NEAR_CAP || c[0] > CHUNK_CAP, tris: bins.reduce((s, n, i) => s + n * BINS[i].tris, 0) + tp.tris }); }).catch(() => {});
    this.hasDepth = o.occlusion; this.prevDepthVp = vp; this.prevVp = vpN; this.valid = true; this.frame++;
  }
  /** Call with the time since the last displayed frame. Tracks how often frames are late, and the average interval. */
  paced(ms) { if (ms > 250) return; const k = 1 - Math.exp(-ms / 700); this.late = (this.late ?? 0) + ((ms > 20 ? 1 : 0) - (this.late ?? 0)) * k; this.interval = (this.interval ?? ms) + (ms - (this.interval ?? ms)) * k; }
  /**
   * Holds the frame budget by trading clump size (pixels), then resolution, then
   * (in `lite` mode) distant trees and bulbs. Tracks the 85th percentile of recent
   * frames. Everything is measured in time, so slow devices do not react slowly.
   * GPU times alone never cost pixels: they swell when frames overlap or another app is busy. Frames must really be late.
   */
  #budget(ms, width) {
    this.gpuMs = this.gpuMs ? this.gpuMs + (ms - this.gpuMs) * .08 : ms; this.lastMs = ms;
    const now = performance.now(), dt = clamp(now - (this.budgetAt ?? now), 0, 250); this.budgetAt = now; this.budgetFrom ??= now;
    // Load-time contention is not a signal, nor are frames submitted before a resize
    if (!this.opts.adaptive || now - this.budgetFrom < (this.opts.mobile ? 700 : 1500) || width !== this.w) return;
    const { budget, mobile } = this.opts, h = this.recent ??= [];
    h.push({ ms, now }); while (h.length > 30 || (h.length > 5 && now - h[0].now > 600)) h.shift(); if (h.length < 5) return;
    const peak = h.map(x => x.ms).sort((a, b) => a - b)[h.length * .85 | 0], e = peak / (budget * .93), rate = clamp(dt / 16.7, .25, 8), coarsest = this.lite ? 9 : 6.5;
    this.lod = clamp(this.lod * (e > 1 ? 1 + Math.min(e - 1, .5) * .06 : e < .9 ? 1 - (.9 - e) * .08 : 1) ** rate, 3, coarsest);
    // Coarsest acceptable detail and still about to miss 60 fps: give up pixels. Merely being over budget is not enough,
    // because a lightly loaded GPU lowers its clock and its times barely fall with resolution.
    // The further over, the sooner and larger the step.
    this.hot = this.lod >= coarsest && peak > Math.max(15.5, budget * 1.05) && this.late > .2 ? (this.hot ?? 0) + dt : 0;
    if (this.hot > (peak > 25 ? 500 : mobile ? 1000 : 1500)) {
      this.hot = 0; h.length = 0; if (this.raised && this.calm < 6700) this.patience = Math.min((this.patience ?? 3000) * 2, 12000); this.raised = false; this.calm = 0;
      if (this.onOverload?.(clamp(Math.sqrt(14 / peak), .7, .9), this.interval > 23) === false) this.lite = true;
    }
    // Comfortable for a while: ask for quality back, waiting longer each time a raise did not hold
    else if ((this.calm = (this.calm ?? 0) + dt) > (this.raised ? 3000 : this.patience ?? 3000) && (peak < Math.max(14, budget) || this.late < .02)) { if (this.raised) this.patience = 3000; this.calm = 0; h.length = 0; if (this.lod < 6.5) this.lite = false; if (!this.lite) this.raised = !!this.onHeadroom?.(clamp(Math.sqrt(budget / peak), 1.15, 1.6)); }
  }
}
const dynBuf = (g, n) => g.buffer(n, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST);
/** Tileable noise: rg = gradient, b = fbm, a = fine grain. */
function makeNoise(gpu) {
  const N = 256, R = rng(9), grids = new Map(), lat = p => { if (!grids.has(p)) grids.set(p, Float32Array.from({ length: p * p }, () => R())); return grids.get(p); };
  const vn = (x, y, p) => { const g = lat(p), i = Math.floor(x), j = Math.floor(y), f = x - i, q = y - j, u = f * f * (3 - 2 * f), v = q * q * (3 - 2 * q), a = (i, j) => g[((j % p) + p) % p * p + ((i % p) + p) % p]; return (a(i, j) * (1 - u) + a(i + 1, j) * u) * (1 - v) + (a(i, j + 1) * (1 - u) + a(i + 1, j + 1) * u) * v; };
  const h = new Float32Array(N * N), w = new Float32Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let s = 0, a = .5, t = 0; for (let p = 6; p <= 96; p *= 2) { s += a * vn(x / N * p, y / N * p, p); t += a; a *= .55; } h[y * N + x] = clamp((s / t - .5) * 1.9 + .5, 0, 1); w[y * N + x] = clamp((vn(x / N * 128, y / N * 128, 128) * .6 + vn(x / N * 64, y / N * 64, 64) * .4 - .5) * 1.5 + .5, 0, 1); }
  let d = new Uint8Array(N * N * 4); const at = (x, y) => h[((y + N) % N) * N + (x + N) % N]; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) d.set([clamp((at(x + 1, y) - at(x - 1, y)) * 5 + .5, 0, 1) * 255, clamp((at(x, y + 1) - at(x, y - 1)) * 5 + .5, 0, 1) * 255, h[y * N + x] * 255, w[y * N + x] * 255], (y * N + x) * 4);
  const t = gpu.texture(N, N, 'rgba8unorm', GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, { mips: 9 }); for (let l = 0, n = N; l < 9; l++, n >>= 1) { gpu.queue.writeTexture({ texture: t, mipLevel: l }, d, { bytesPerRow: n * 4 }, [n, n]); const m = n >> 1; if (!m) break; const e = new Uint8Array(m * m * 4); for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let c = 0; c < 4; c++) e[(y * m + x) * 4 + c] = (d[(y * 2 * n + x * 2) * 4 + c] + d[(y * 2 * n + x * 2 + 1) * 4 + c] + d[((y * 2 + 1) * n + x * 2) * 4 + c] + d[((y * 2 + 1) * n + x * 2 + 1) * 4 + c]) / 4; d = e; }
  return t;
}
