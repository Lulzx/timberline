/** Renders each mode's sound offline to WAV and checks levels: node tools/sound.mjs [out dir] [scene]. */
import { open } from './browser.mjs'; import { writeFileSync, mkdirSync } from 'node:fs'; import path from 'node:path';
const out = process.argv[2] ?? 'sound', only = process.argv[3]; mkdirSync(out, { recursive: true });
/** keys: [from, to, code] in seconds. */
const SCENES = {
  flight: { mode: 'cine', t: 8, seconds: 10 }, high: { mode: 'cine', t: 0, seconds: 6 },
  ride: { mode: 'ride', seconds: 12, steer: true, keys: [[7, 8, 'Space']] }, boost: { mode: 'ride', seconds: 12, steer: true, keys: [[1, 12, 'ShiftLeft']] },
  brake: { mode: 'ride', seconds: 8, steer: true, keys: [[1, 5, 'ShiftLeft'], [5, 8, 'KeyS']] },
  forest: { mode: 'fly', seconds: 14 }, evening: { mode: 'fly', seconds: 14, lights: true },
};
let bad = 0; const names = Object.keys(SCENES).filter(n => !only || n === only);
const { page, close } = await open('manual&nohud&res=360', { w: 640, h: 360 });
for (const name of names) {
  const r = await page.evaluate(async ({ mode, t = 0, seconds, steer, keys = [], lights }) => {
    const { sound, rider, course, gpu, world, R } = engine, ctx = new OfflineAudioContext(2, seconds * 48000, 48000), FPS = 60;
    engine.setMode(mode); engine.setT(t); engine.keys.clear(); R.lights = lights ? 1 : 0; Object.assign(sound, { was: null, trees: undefined, speed: 0, next: { bird: 2, creak: 6, slough: 9 } });
    if (mode === 'fly') { const p = course.at(4000), at = [-1, 1].flatMap(s => [60, 90, 120].map(d => [p.p[0] + p.side[0] * d * s, p.p[2] + p.side[2] * d * s])).sort((a, b) => sound.forest(...b) - sound.forest(...a))[0]; engine.fly.eye = [at[0], world.height(...at) + 3, at[1]]; }
    await sound.attach(ctx); let i = 0, top = 0, crashes = 0, was = 0;
    const frame = async () => {
      const s = i / FPS; engine.keys.clear(); for (const [a, b, k] of keys) if (s >= a && s < b) engine.keys.add(k);
      if (steer) { const n = course.nearest(rider.pos[0], rider.pos[2], -1), a = course.at(n.i * 4 + 26); let d = Math.atan2(a.p[2] - rider.pos[2], a.p[0] - rider.pos[0]) + .5 * Math.sin(s * 1.6) - rider.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); if (Math.abs(d) > .06) engine.keys.add(d > 0 ? 'KeyD' : 'KeyA'); }
      if (lights) R.lights = 1; engine.tick(1 / FPS); if (i % 8 === 0) await gpu.queue.onSubmittedWorkDone(); top = Math.max(top, Math.hypot(...rider.vel)); crashes += rider.crash > 0 && !was; was = rider.crash > 0;
      if (++i < seconds * FPS) ctx.suspend(i / FPS).then(frame);
      await ctx.resume();
    };
    ctx.suspend(0).then(frame); const b = await ctx.startRendering(), l = b.getChannelData(0), q = b.getChannelData(1), pcm = new Int16Array(l.length * 2); let peak = 0, e = 0, wrong = 0;
    for (let k = 0; k < l.length; k++) for (const [c, x] of [[0, l[k]], [1, q[k]]]) { if (!Number.isFinite(x)) wrong++; peak = Math.max(peak, Math.abs(x)); e += x * x; pcm[k * 2 + c] = Math.max(-1, Math.min(1, x)) * 32767; }
    const u = new Uint8Array(pcm.buffer); let str = ''; for (let k = 0; k < u.length; k += 32768) str += String.fromCharCode(...u.subarray(k, k + 32768));
    return { pcm: btoa(str), peak: +peak.toFixed(3), rms: +(10 * Math.log10(e / l.length / 2)).toFixed(1), wrong, top: +top.toFixed(1), crashes, trees: +(sound.trees ?? 0).toFixed(2), gpu: gpu.errors.length };
  }, SCENES[name]);
  const data = Buffer.from(r.pcm, 'base64'), h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(48000, 24); h.writeUInt32LE(192000, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40); writeFileSync(path.join(out, name + '.wav'), Buffer.concat([h, data])); delete r.pcm;
  const ok = !r.wrong && r.peak < 1 && r.peak > .02 && r.rms > -50 && r.rms < -9 && !r.gpu; console.log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(r)); bad += !ok;
}
await close(); process.exit(bad ? 1 : 0);
