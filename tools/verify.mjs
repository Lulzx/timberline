/** Correctness checks: occlusion culling must not change the picture; ride physics must stay on the snow and progress. */
import { open } from './browser.mjs'; const part = process.argv[2] ?? 'all', shot = process.argv[3] ?? 'ride.png'; const { page, close } = await open('manual&nohud&res=1080'); let bad = 0; const ok = (n, c, d) => { console.log(c ? 'PASS' : 'FAIL', n, d); bad += !c; };
const grab = (t, occ) => page.evaluate(async ([t, occ]) => { const R = engine.R; R.opts.occlusion = occ; R.opts.shutter = 0; engine.setT(t); const g = engine.gpu; for (let i = 0; i < 48; i++) { engine.tick(1 / 6000); await g.queue.onSubmittedWorkDone(); } await new Promise(r => setTimeout(r, 40));
  const tx = R.hist[(R.frame - 1) & 1], b = g.device.createBuffer({ size: 0 + Math.ceil(R.w * 8 / 256) * 256 * R.h, usage: 9 }); return { visible: R.stats.visible, over: R.stats.overflow, d: await (async () => { const D = R.depth, bb = g.device.createBuffer({ size: Math.ceil(R.w * 4 / 256) * 256 * R.h, usage: 9 }), e = g.device.createCommandEncoder(); void tx; void b; e.copyTextureToBuffer({ texture: D, aspect: 'depth-only' }, { buffer: bb, bytesPerRow: Math.ceil(R.w * 4 / 256) * 256 }, [R.w, R.h]); g.queue.submit([e.finish()]); await bb.mapAsync(1); const f = new Float32Array(bb.getMappedRange()); (window.dep ??= {})[occ] = f.slice(); return f.length; })() }; }, [t, occ]);
await page.evaluate(() => { const T = GPUTextureUsage, R = engine.R; const o = engine.gpu.texture.bind(engine.gpu); engine.gpu.texture = (w, h, f, u, x) => o(w, h, f, f === 'depth32float' ? u | T.COPY_SRC : u, x); const w = R.w; R.resize(w - 2, R.h); R.resize(w, R.h); });
if (part !== 'ride') for (const t of [2, 9, 14, 21, 27]) { const a = await grab(t, false), b = await grab(t, true); const diff = await page.evaluate(() => { const a = dep[false], b = dep[true]; let n = 0, hit = 0; for (let i = 0; i < a.length; i++) hit += a[i] > 0; if (hit < a.length * .3) return 100; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > .02 * Math.max(a[i], 1e-7)) n++; return n / a.length * 100; }); ok(`occlusion t=${t}`, diff < .3 && !a.over && !b.over, `${a.visible} -> ${b.visible} trees drawn, ${diff.toFixed(3)}% depth pixels differ`); }
const ride = part === 'occlusion' ? null : await page.evaluate(async () => { engine.setMode('ride'); const r = engine.rider, w = engine.world, c = engine.course; let under = 0, crashes = 0, was = 0, top = 0, air = 0; const s0 = c.nearest(r.pos[0], r.pos[2], -1).i;
  for (let i = 0; i < 60 * 40; i++) { const n = c.nearest(r.pos[0], r.pos[2], -1), a = c.at(n.i * 4 + 26), want = Math.atan2(a.p[2] - r.pos[2], a.p[0] - r.pos[0]); let d = want - r.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); r.step(1 / 60, { x: Math.max(-1, Math.min(1, d * 3)), jump: i % 300 > 280, tuck: 0, brake: 0 }); if (i % 20 === 0) await new Promise(r => setTimeout(r)); if (!r.pos.every(Number.isFinite)) return { nan: i }; under += r.pos[1] < w.height(r.pos[0], r.pos[2]) - .3; crashes += r.crash > 0 && !was; was = r.crash > 0; top = Math.max(top, Math.hypot(...r.vel)); air = Math.max(air, r.air); }
  engine.tick(1 / 60); return { metres: (c.nearest(r.pos[0], r.pos[2], -1).i - s0) * 4, under, crashes, top: +top.toFixed(1), air: +air.toFixed(2), treesNearby: r.near?.length }; });
if (ride) ok('ride', ride.metres > 500 && ride.treesNearby > 0 && ride.under === 0 && ride.air > .4, JSON.stringify(ride)); ok('gpu errors', await page.evaluate(() => engine.gpu.errors.length === 0), await page.evaluate(() => engine.gpu.errors.slice(0, 2).join('|')));
if (ride) { const hit = await page.evaluate(async () => { const r = engine.rider; engine.setMode('cine'); engine.setMode('ride'); r.key = null; for (let k = 0; k < 40; k++) { r.collide(); await new Promise(q => setTimeout(q, 5)); } if (!r.near?.length) return 'no trees'; const t = r.near[0]; r.crash = 0; r.pos = [t[0], t[3], t[1]]; r.collide(); return r.crash > 0; }); ok('tree collision', hit === true, hit); }
// Rider aimed straight at a kicker must fly; dropped on a rail must grind to its end
if (ride) { const f = await page.evaluate(async () => { const { KICKERS, RAILS } = await import('/game/features.js'), r = engine.rider, w = engine.world, c = engine.course, idle = { x: 0, jump: false, tuck: 0, brake: 0 }, o = { kickers: [], rails: [] };
  const put = (s, v, sp, up) => { r.reset(s); const a = c.at(s), p = [a.p[0] + a.side[0] * v, 0, a.p[2] + a.side[2] * v]; p[1] = w.height(p[0], p[2]) + up; r.pos = p; r.vel = a.d.map(q => q * sp); r.near = []; };
  for (const k of KICKERS) { put(k.s - k.L - 4, k.v, 17, 0); let air = 0; for (let i = 0; i < 180; i++) { r.step(1 / 60, idle); air = Math.max(air, r.air); } o.kickers.push(+air.toFixed(2)); }
  w.rails.forEach((q, i) => { const d = q.b.map((v, j) => v - q.a[j]), L = Math.hypot(...d); put(RAILS[i].s, RAILS[i].v, 14, 0); r.pos = q.a.map((v, j) => v + d[j] * .04); r.vel = d.map(v => v / L * 14); r.yaw = Math.atan2(d[2], d[0]); let n = 0; for (let j = 0; j < 180; j++) { r.step(1 / 60, idle); n += r.grind ? 1 : 0; } o.rails.push(+(n / 60 * 14 / L).toFixed(2)); }); return o; });
  ok('kickers', f.kickers.every(a => a > .35), 'air s ' + f.kickers.join(' ')); ok('rails', f.rails.every(a => a > .6), 'fraction ground ' + f.rails.join(' ')); }
if (ride) await page.evaluate(async () => { engine.setMode('cine'); engine.setMode('ride'); engine.keys.add('KeyD'); for (let i = 0; i < 150; i++) { if (i === 40) { engine.keys.clear(); engine.keys.add('KeyA'); } if (i === 100) engine.keys.clear(); engine.tick(1 / 60); await engine.gpu.queue.onSubmittedWorkDone(); } }); if (ride) await page.screenshot({ path: shot });
if (part === 'all') {
  // Submit different sizes before any timestamp callback can run. A timer
  // that reads mutable renderer state on completion will report the last size.
  const check = await page.evaluate(async () => {
    const { R, gpu, world } = engine, samples = [];
    await gpu.queue.onSubmittedWorkDone();
    const first = R.frame;
    const views = [[1280, 720, 4], [960, 540, 6], [1280, 720, 5]];
    R.onGpu = (ms, data) => { samples[data.frame - first] = data; };
    for (const [w, h, lod] of views) {
      gpu.canvas.width = w;
      gpu.canvas.height = h;
      R.resize(w, h);
      R.lod = lod;
      engine.setT(2);
      engine.tick(1 / 60);
    }
    await gpu.queue.onSubmittedWorkDone();
    R.onGpu = null;
    const tagged = views.every(([w, h, lod], i) => {
      const s = samples[i];
      return s?.width === w && s.height === h && s.lod === lod &&
        s.terrainTris > 0 && s.passes.bloom > 0 && s.passes.final > 0;
    });
    return { tagged, timer: gpu.timer.on, bytes: world.trackBytes, format: world.heightTex.format, errors: gpu.errors };
  });
  ok('compact course data', check.bytes > 0 && check.bytes < 32 * 1024 * 1024 && check.format === 'r32float', check.bytes);
  if (check.timer) ok('GPU samples match submitted frames', check.tagged, check.tagged);
  ok('resize GPU errors', !check.errors.length, check.errors);
}
await close(); process.exit(bad ? 1 : 0);
