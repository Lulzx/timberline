/** node tools/shots.mjs outDir t1 t2 ... : deterministic stills from the cinematic, each warmed up with 24 frames. */
import { open } from './browser.mjs'; import { mkdirSync } from 'node:fs';
const [out = 'shots', ...ts] = process.argv.slice(2); mkdirSync(out, { recursive: true }); const { page, close } = await open('manual&nohud&' + (process.env.Q ?? ''));
console.log(await page.evaluate(() => ({ boot: engine.bootMs | 0, trees: engine.world.treeCount, course: engine.course.length })));
for (const t of ts.length ? ts : [1, 5, 9, 12, 15, 18, 22, 26, 29]) {
  const s = await page.evaluate(async t => { engine.setT(t - .5); for (let i = 0; i < 30; i++) { engine.tick(1 / 60); await engine.gpu.queue.onSubmittedWorkDone(); } await new Promise(r => setTimeout(r, 60)); return { gpu: +engine.R.lastMs?.toFixed(2), ...Object.fromEntries(Object.entries(engine.gpu.timer.ms).map(([k, v]) => [k, +v.toFixed(2)])), vis: engine.R.stats.visible, occ: engine.R.stats.occluded, near: engine.R.stats.near, tris: engine.R.stats.tris, bins: engine.R.stats.bins?.join(), over: engine.R.stats.overflow }; }, +t);
  await page.screenshot({ path: `${out}/t${t}.png` }); console.log(t, JSON.stringify(s)); }
await close();
