/** The wrapping track map must hold every recent slice near the rider, and nothing left over from an earlier lap of the map. */
import { open } from './browser.mjs'; const { page, close } = await open('manual&nohud&res=360&mode=ride', { w: 640, h: 360 });
const r = await page.evaluate(async () => {
  const e = engine, R = e.R, r = e.rider, t = R.track, N = 2048, px = .025, out = [], dev = e.gpu.device, read = dev.createBuffer({ size: N * N * 4, usage: 9 });
  const f16 = h => { const x = h >> 10 & 31, m = h & 1023; return x ? 2 ** (x - 15) * (1 + m / 1024) : 2 ** -14 * m / 1024; };
  for (let lap = 0; lap < 6; lap++) {
    for (let i = 0; i < 240; i++) { e.keys.clear(); if (lap % 2) e.keys.add('ShiftLeft'); e.keys.add(Math.sin(i / 30) > 0 ? 'KeyD' : 'KeyA'); e.tick(1 / 60); if (i % 8 === 0) await e.gpu.queue.onSubmittedWorkDone(); }
    const enc = dev.createCommandEncoder(); enc.copyBufferToBuffer(t.map, 0, read, 0, N * N * 4); dev.queue.submit([enc.finish()]); await read.mapAsync(1); const m = new Uint32Array(read.getMappedRange().slice(0)); read.unmap();
    const at = (x, z) => { const w = v => ((Math.floor(v / px) % N) + N) % N; return m[w(z) * N + w(x)]; }, inside = (x, z, k) => Math.max(Math.abs(x - t.at[0]), Math.abs(z - t.at[1])) < k;
    const near = r.stamps.filter((s, i) => i && s.join && inside(s.x, s.z, 22)), missing = near.filter(s => f16(at(s.x, s.z) & 65535) < .003).length;
    // Any pressed texel in the window must have a slice close by
    let stale = 0, pressed = 0; const all = r.stamps.filter(s => inside(s.x, s.z, 30)); for (let j = 0; j < N; j += 9) for (let i = 0; i < N; i += 9) { const x = t.at[0] + (i - N / 2 + .5) * px, z = t.at[1] + (j - N / 2 + .5) * px; if (!at(x, z)) continue; pressed++; if (!all.some(s => Math.hypot(s.x - x, s.z - z) < 2.2)) stale++; }
    out.push({ s: Math.round(Math.hypot(r.pos[0], r.pos[2])), slices: near.length, missing, pressed, stale });
  } return { out, errors: e.gpu.errors.length };
}); const ok = r.out.every(x => !x.missing && !x.stale) && r.out.some(x => x.slices > 50) && !r.errors; console.log(ok ? 'PASS' : 'FAIL', 'track map', JSON.stringify(r)); await close(); process.exit(ok ? 0 : 1);
