/** Frame pacing on simulated screens: node tools/pace.mjs. No browser needed. */
import { Pacer } from '../engine/pace.js'; let bad = 0; const ok = (n, c, d) => { console.log(c ? 'PASS' : 'FAIL', n, JSON.stringify(d)); bad += !c; };
/** Runs a screen of `hz` with a GPU needing cost(t) ms per frame. Returns how even the last ten seconds were. */
const run = (hz, cost, seconds = 60) => {
  const p = new Pacer(), T = 1000 / hz, shown = []; let t = 0, gap = T, seed = 1; const jitter = () => ((seed = seed * 16807 % 2147483647) / 2147483647 - .5);
  while (t < seconds * 1000) { t += gap; const drawn = p.tick(gap + jitter() * .6); if (drawn) shown.push([t, drawn]); gap = drawn ? T * Math.max(1, Math.ceil(cost(t) * (1 + jitter() * .3) / T)) : T; }
  const g = shown.filter(s => s[0] > (seconds - 10) * 1000).map(s => s[1]), mean = g.reduce((a, b) => a + b) / g.length; return { fps: Math.round(1000 / mean), uneven: +(g.filter(x => Math.abs(x - mean) > 3).length / g.length).toFixed(3), every: p.every, budget: +p.budget(11).toFixed(1) };
};
let r = run(60, () => 9); ok('60 Hz: draws every frame', r.every === 1 && r.fps === 60 && r.budget === 11, r);
r = run(60, () => 20); ok('60 Hz: never skips below 60 fps on purpose', r.every === 1, r);
r = run(120, () => 6); ok('120 Hz, fast GPU: full 120 fps', r.every === 1 && r.fps >= 118 && r.uneven < .02, r);
r = run(120, () => 8.6, 32); ok('120 Hz, GPU just too slow: steady 60', r.fps >= 58 && r.fps <= 62 && r.uneven < .02, r);
r = run(120, t => t < 15000 ? 9.5 : 5, 60); ok('120 Hz: back to 120 fps once it can', r.every === 1 && r.fps >= 118, r);
r = run(144, () => 9, 45); ok('144 Hz: steady 72', r.fps >= 70 && r.fps <= 74 && r.uneven < .02, r);
r = run(90, () => 13); ok('90 Hz: does not drop to 45 on purpose', r.every === 1, r); process.exit(bad ? 1 : 0);
