/** Real-time flight with Chrome compositor and WebGPU timing. */
import { writeFile } from 'node:fs/promises';
import { open } from './browser.mjs';

const args = process.argv.slice(2);
const option = name => args.find(x => x.startsWith(name + '='))?.slice(name.length + 1);
const { page, close } = await open(args.find(x => !x.startsWith('--')) ?? '', { headless: !args.includes('--headed') });
const round = n => +n.toFixed(2);
function summary(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const q = p => round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]);
  return { p50: q(.5), p95: q(.95), p99: q(.99), max: q(1) };
}

try {
  const cdp = await page.context().newCDPSession(page);
  const displayed = [];
  let start, end;
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) {
      if (e.name === 'Display::FrameDisplayed') displayed.push(e.ts);
      if (e.name === 'flight-start') start = e.ts;
      if (e.name === 'flight-end') end = e.ts;
    }
  });
  await cdp.send('Tracing.start', {
    categories: '-*,disabled-by-default-display.framedisplayed,blink.user_timing',
    transferMode: 'ReportEvents'
  });
  const { samples, callbacks, ...info } = await page.evaluate(async () => {
    const { R, gpu, world } = engine, samples = [], callbacks = [];
    let startLod = R.lod;
    engine.setT(0);
    const warmup = setInterval(() => { startLod = Math.max(startLod, R.lod); }, 50);
    await new Promise(resolve => setTimeout(resolve, 2500));
    clearInterval(warmup);
    engine.setT(0);
    const t0 = performance.mark('flight-start').startTime;
    R.onGpu = (ms, sample) => samples.push({ ...sample, ms });
    await new Promise(done => {
      function record(now) {
        callbacks.push({
          t: Math.max(0, now - t0), frame: R.frame - 1, res: R.w + 'x' + R.h,
          lod: R.lod, visible: R.stats.visible, tris: R.stats.tris, overflow: R.stats.overflow
        });
        if (now - t0 < 30000) requestAnimationFrame(record);
        else done();
      }
      requestAnimationFrame(record);
    });
    performance.mark('flight-end');
    R.onGpu = null;
    await gpu.queue.onSubmittedWorkDone();
    return {
      samples, callbacks, bootMs: +engine.bootMs.toFixed(1), trackBytes: world.trackBytes,
      res: callbacks.at(-1).res, trees: world.treeCount, budget: R.opts.budget,
      startupMaxClumpPx: +startLod.toFixed(2), errors: gpu.errors, lost: gpu.lost
    };
  });
  const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.end');
  await complete;
  // Chrome reports display compositor events, including in headless mode.
  // These do not establish physical monitor scanout or unique game frames.
  const displayMs = displayed.filter(t => t >= start && t < end).sort((a, b) => a - b).map(t => (t - start) / 1000);
  const intervals = ts => ts.slice(1).map((t, i) => t - ts[i]);
  const gpu = samples.map(s => s.ms);
  const pct = limit => gpu.length ? round(100 * gpu.filter(ms => ms > limit).length / gpu.length) : null;
  const passes = [...new Set(samples.flatMap(s => Object.keys(s.passes)))];
  const resolutionHistory = [];
  for (const { t, res } of callbacks) {
    if (resolutionHistory.at(-1)?.res !== res) resolutionHistory.push({ t: round(t), res, frames: 0 });
    resolutionHistory.at(-1).frames++;
  }
  const result = {
    ...info, frames: callbacks.length - 1, frame: summary(intervals(callbacks.map(c => c.t))),
    compositor: displayMs.length ? { events: displayMs.length, fps: round(displayMs.length * 1e6 / (end - start)), interval: summary(intervals(displayMs)) } : null,
    gpuSamples: gpu.length, gpu: summary(gpu), overBudgetPct: pct(info.budget), over16_7Pct: pct(16.7),
    resolutionHistory, visible: summary(callbacks.map(c => c.visible)), tris: summary(callbacks.map(c => c.tris)),
    clumpPx: summary(callbacks.map(c => c.lod)), listOverflowFrames: callbacks.filter(c => c.overflow).length,
    shadowSlices: samples.reduce((n, s) => n + s.slices, 0),
    passes: Object.fromEntries(passes.map(k => [k, summary(samples.map(s => s.passes[k]))?.p50]))
  };
  console.log(JSON.stringify(result));
  if (option('--json')) await writeFile(option('--json'), JSON.stringify({ result, samples, callbacks, displayMs }) + '\n');
  const byFrame = new Map(samples.map(s => [s.frame, s]));
  for (let t = 0; t < 30000; t += 2000) {
    const group = callbacks.filter(c => c.t >= t && c.t < t + 2000);
    const times = summary(group.map(c => byFrame.get(c.frame)?.ms));
    console.log(t / 1000 + 's', times ?? 'no timestamps', 'lod', summary(group.map(c => c.lod))?.p50, group.at(-1)?.res);
  }
  if (option('--shot')) await page.screenshot({ path: option('--shot') });
  if (info.errors.length || info.lost || result.listOverflowFrames) process.exitCode = 1;
} finally {
  await close();
}
