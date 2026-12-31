/** Real-time ride at a fixed resolution: GPU time per pass and CPU time per frame. node tools/ridebench.mjs [seconds] [lines] [off: track,spray]. */
import { open } from './browser.mjs'; const seconds = +(process.argv[2] ?? 12), lines = process.argv[3] ?? 1152;
const { page, close } = await open(`fixed&nohud&mode=ride&res=${lines}`, { w: 2048, h: 1152 }); await page.mouse.click(900, 300); await page.waitForTimeout(2500);
const off = process.argv[4] ?? '';
if (off.includes('spray')) await page.evaluate(() => { engine.rider.puff = () => {}; });
if (off.includes('track')) await page.evaluate(() => { const R = engine.R, f = R.render; R.track.at = null; R.render = function (c, d) { return f.call(this, c, { ...d, stamps: undefined }); }; });
const r = await page.evaluate(async seconds => {
  const e = engine, { R, rider: r, course: c } = e, gpu = [], pass = {}, cpu = [], gaps = []; R.onGpu = (ms, d) => { gpu.push(ms); for (const k in d.passes) (pass[k] ??= []).push(d.passes[k]); };
  const parts = {}; const time = (o, k, n) => { const f = o[k]; if (!f) return; o[k] = function (...a) { const t = performance.now(), v = f.apply(this, a); parts[n] = (parts[n] ?? 0) + performance.now() - t; return v; }; }; time(r, 'step', 'physics'); time(r, 'mesh', 'mesh'); time(R, 'render', 'render'); if (e.sound) time(e.sound, 'update', 'sound');
  let last = performance.now(), n = 0; const end = last + seconds * 1000;
  await new Promise(done => { const f = now => { const near = c.nearest(r.pos[0], r.pos[2], -1), a = c.at(near.i * 4 + 26); let d = Math.atan2(a.p[2] - r.pos[2], a.p[0] - r.pos[0]) - r.yaw + .35 * Math.sin(now / 700); d = Math.atan2(Math.sin(d), Math.cos(d)); e.keys.clear(); if (Math.abs(d) > .08) e.keys.add(d > 0 ? 'KeyD' : 'KeyA'); gaps.push(now - last); last = now; n++; now < end ? requestAnimationFrame(f) : done(); }; requestAnimationFrame(f); });
  const q = (a, p) => +[...a].sort((x, y) => x - y)[a.length * p | 0]?.toFixed(2); for (const k in parts) parts[k] = +(parts[k] / n).toFixed(3);
  return { fps: +(1000 / (gaps.slice(5).reduce((a, b) => a + b) / (gaps.length - 5))).toFixed(1), late: gaps.filter(g => g > 20).length, gpu: [q(gpu, .5), q(gpu, .95)], pass: Object.fromEntries(Object.entries(pass).map(([k, v]) => [k, q(v, .5)])), cpuMsPerFrame: parts, res: R.w + 'x' + R.h };
}, seconds); console.log(JSON.stringify(r)); await close();
