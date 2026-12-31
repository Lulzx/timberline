/** Measure frame-to-frame shimmer after TAA has settled, over a full jitter cycle. */
import { open } from './browser.mjs';
const { page, close } = await open('manual&nohud&res=1080');
try {
  for (const t of [2, 21, 27]) {
    const result = await page.evaluate(async t => {
      const { R, gpu } = engine;
      const canvas = document.createElement('canvas');
      canvas.width = R.w;
      canvas.height = R.h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      engine.setT(t);
      let prev, sum = 0, spikes = 0, count = 0;
      for (let i = 0; i < 49; i++) {
        engine.tick(0);
        if (i >= 32) {
          ctx.drawImage(gpu.canvas, 0, 0);
          const pixels = ctx.getImageData(0, 0, R.w, R.h).data;
          if (prev) for (let j = 0; j < pixels.length; j += 4) {
            const delta = Math.abs(pixels[j] - prev[j]) + Math.abs(pixels[j+1] - prev[j+1]) + Math.abs(pixels[j+2] - prev[j+2]);
            spikes += delta > 36;
            sum += delta;
            count++;
          }
          prev = pixels;
        }
        await gpu.queue.onSubmittedWorkDone();
      }
      if (!prev.some((v, i) => i % 4 === 0 && v > 32) || gpu.errors.length || R.stats.overflow) throw Error('Invalid frame');
      return { meanChannelDelta: sum / (3 * count), spikesPerMillion: Math.round(spikes * 1e6 / count) };
    }, t);
    console.log(t, result);
  }
} finally {
  await close();
}
