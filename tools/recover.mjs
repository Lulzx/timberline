/** Resolution must hold while frames are on time, drop only when they are late, and climb back quickly. */
import { open } from './browser.mjs'; const { page, close } = await open('nohud&res=1080&mode=ride'); let bad = 0; const ok = (n, c, d) => { console.log(c ? 'PASS' : 'FAIL', n, d); bad += !c; };
const h = () => page.evaluate(() => engine.R.h), wait = ms => page.waitForTimeout(ms);
/** Replaces the measured GPU time and frame interval with fixed ones; null restores the real thing. */
const fake = (gpu, frame) => page.evaluate(([gpu, frame]) => { const { R, gpu: g } = engine, T = Object.getPrototypeOf(g.timer), P = Object.getPrototypeOf(R); g.timer.read = gpu ? function (f) { T.read.call(this, (ms, p) => f(gpu, p)); } : T.read; R.paced = frame ? () => P.paced?.call(R, frame) : P.paced ?? (() => {}); }, [gpu, frame]);
/** Lowest resolution seen over a while. */
const lowest = async ms => { let m = 1e9; for (let t = 0; t < ms; t += 250) { await wait(250); m = Math.min(m, await h()); } return m; };
const climb = async full => { const t = Date.now(); while (await h() < full && Date.now() - t < 25000) await wait(250); return ((Date.now() - t) / 1000).toFixed(1); };
await wait(2000); const full = await h();
await fake(22, 8.3); const held = await lowest(7000); ok('holds while frames are on time, whatever the GPU timer says', held === full, held);
await fake(22, 21); const mild = await lowest(7000); ok('a little late: loses a quarter at most', mild < full && mild >= full * .74, mild);
await fake(6, 8.3); let s = await climb(full); ok('climbs back to full', await h() === full, `${mild} -> ${await h()} in ${s} s`);
await fake(40, 40); const deep = await lowest(7000); ok('a slow GPU still gets relief', deep < full * .7, deep);
await fake(6, 8.3); s = await climb(full); ok('climbs back from the bottom', await h() === full, `${deep} -> ${await h()} in ${s} s`);
ok('gpu errors', !(await page.evaluate(() => engine.gpu.errors.length)), 0); await close(); process.exit(bad ? 1 : 0);
