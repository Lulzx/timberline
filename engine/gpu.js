/** Device setup, small resource helpers and a per-pass GPU timer. */
export class GPU {
  static async create(canvas) {
    if (!navigator.gpu) throw new Error('WebGPU is not available in this browser. Use Chrome/Edge 113+ or Safari 26+.');
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) throw new Error('No WebGPU adapter found.');
    const features = ['timestamp-query', 'rg11b10ufloat-renderable'].filter(f => adapter.features.has(f));
    const device = await adapter.requestDevice({ requiredFeatures: features });
    const g = new GPU(); g.adapter = adapter; g.device = device; g.queue = device.queue; g.canvas = canvas; g.errors = [];
    device.addEventListener('uncapturederror', e => { g.errors.push(e.error.message); if (g.errors.length < 8) console.error('[gpu]', e.error.message); });
    device.lost.then(i => { g.lost = i.message; console.error('[gpu lost]', i.message); });
    g.ctx = canvas.getContext('webgpu'); g.format = navigator.gpu.getPreferredCanvasFormat();
    g.ctx.configure({ device, format: g.format, alphaMode: 'opaque' });
    g.timer = new Timer(g, features.includes('timestamp-query'));
    return g;
  }
  buffer(size, usage, label) { return this.device.createBuffer({ size: Math.ceil(size / 4) * 4, usage, label }); }
  bufferFrom(data, usage, label) { const b = this.buffer(data.byteLength, usage | GPUBufferUsage.COPY_DST, label); this.queue.writeBuffer(b, 0, data); return b; }
  module(code, label) {
    const m = this.device.createShaderModule({ code, label });
    m.getCompilationInfo().then(i => { for (const e of i.messages) if (e.type === 'error') console.error(`[wgsl ${label}] ${e.lineNum}:${e.linePos} ${e.message}\n${code.split('\n')[e.lineNum - 1]}`); });
    return m;
  }
  compute(module, entryPoint, layouts) { return this.device.createComputePipelineAsync({ label: entryPoint, layout: this.device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint } }); }
  layout(entries, label) { return this.device.createBindGroupLayout({ label, entries: entries.map((e, binding) => ({ binding, ...e })) }); }
  group(layout, resources) { return this.device.createBindGroup({ layout, entries: resources.map((r, binding) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r })) }); }
  texture(w, h, format, usage, o = {}) { return this.device.createTexture({ size: [w, h, o.layers ?? 1], format, usage, mipLevelCount: o.mips ?? 1, label: o.label }); }
}
// A cut can refresh 15 shadow slices (compute + render) before the scene.
const MAXP = 40;
class Timer {
  constructor(g, on) {
    this.on = on; this.g = g; this.ms = {}; this.total = 0; this.pool = []; this.made = 0;
    if (on) { this.qs = g.device.createQuerySet({ type: 'timestamp', count: MAXP * 2 }); this.res = g.buffer(MAXP * 16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC); }
  }
  begin() { this.names = []; }
  /** timestampWrites for the next pass. */
  pass(name) { if (!this.on || !this.names || this.names.length >= MAXP) return undefined; const i = this.names.push(name) - 1; return { querySet: this.qs, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 }; }
  // Measure elapsed time across a chain without summing overlapping passes.
  span(name) {
    const writes = this.pass(name);
    if (!writes) return [];
    const { querySet, beginningOfPassWriteIndex, endOfPassWriteIndex } = writes;
    return [{ querySet, beginningOfPassWriteIndex }, { querySet, endOfPassWriteIndex }];
  }
  resolve(enc) {
    if (!this.on || !this.names.length) return; this.cur = this.pool.pop() ?? null;
    if (!this.cur && this.made < 6) { this.made++; this.cur = this.g.buffer(MAXP * 16, GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST); }
    if (!this.cur) return;
    enc.resolveQuerySet(this.qs, 0, this.names.length * 2, this.res, 0); enc.copyBufferToBuffer(this.res, 0, this.cur, 0, this.names.length * 16);
  }
  /** Reads back asynchronously; onFrame gets the wall GPU time from first pass start to last pass end. */
  read(onFrame) {
    const b = this.cur, names = this.names; this.cur = null; if (!b) return;
    b.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigInt64Array(b.getMappedRange(0, names.length * 16).slice(0)); b.unmap(); this.pool.push(b);
      let lo = null, hi = null; const ms = {};
      names.forEach((n, i) => { const a = t[i * 2], z = t[i * 2 + 1]; if (z < a || a === 0n) return; ms[n] = (ms[n] ?? 0) + Number(z - a) / 1e6; if (lo === null || a < lo) lo = a; if (hi === null || z > hi) hi = z; });
      if (lo === null) return; this.ms = ms; this.total = Number(hi - lo) / 1e6; onFrame?.(this.total, ms);
    }).catch(() => {});
  }
}
