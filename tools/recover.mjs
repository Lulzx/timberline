/** Resolution must climb back after a temporary overload. */
import { open } from './browser.mjs'; const { page, close } = await open('nohud&res=1080'); const h = () => page.evaluate(() => engine.R.h);
await page.waitForTimeout(2500); const full = await h(); await page.evaluate(() => { for (let i = 0; i < 4; i++) engine.R.onOverload(); }); const low = await h(), seen = [low]; let last = low;
for (let i = 0; i < 90 && last < full; i++) { await page.waitForTimeout(500); last = await h(); if (last !== seen.at(-1)) seen.push(last); }
const ok = low < full && last > low; console.log(ok ? 'PASS' : 'FAIL', 'resolution recovery', full, '->', seen.join(' -> '), await page.evaluate(() => engine.gpu.errors.length), 'gpu errors'); await close(); process.exit(ok ? 0 : 1);
