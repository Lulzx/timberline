/** Replay the wide phone view at the adaptive controller's 540p floor.
 * Touch emulation selects mobile rendering. GPU timings are the host's. */
import { open } from './browser.mjs';
const { page, close } = await open('manual&nohud&res=540&lod=6.5', { w: 839, h: 324, touch: true });
try {
  for (const t of [2, 7, 10, 14, 21, 24, 27]) {
    const result = await page.evaluate(async t => {
      const { R, gpu } = engine, samples = [], counts = [];
      engine.setT(t - .5);
      for (let i = 0; i < 45; i++) {
        engine.tick(1 / 60);
        await gpu.queue.onSubmittedWorkDone();
        if (R.stats.overflow || gpu.errors.length) throw Error('Invalid frame');
        if (i >= 15) { samples.push(R.lastMs); counts.push(R.stats.tris); }
      }
      const median = a => a.sort((a, b) => a - b)[a.length >> 1];
      return { tris: median(counts), gpuMs: median(samples)?.toFixed(2), bins: R.stats.bins.join(',') };
    }, t);
    console.log(t, result);
    if (process.argv[2]) await page.screenshot({ path: process.argv[2] + t + '.png', scale: 'css' });
  }
} finally { await close(); }
