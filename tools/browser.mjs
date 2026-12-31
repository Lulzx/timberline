import { chromium } from 'playwright-core'; import { serve } from './serve.mjs';
export async function open(query, { w = 1920, h = 1080, touch = false, headless = true } = {}) {
  const port = 5190 + Math.floor(Math.random() * 500), base = process.env.BASE ?? `http://127.0.0.1:${port}`, server = process.env.BASE ? { close() {} } : await serve(port);
  const browser = await chromium.launch({ channel: 'chrome', headless, args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--disable-dawn-features=timestamp_quantization', '--hide-scrollbars', ...(process.env.RESOLVE ? [`--host-resolver-rules=MAP ${process.env.RESOLVE}`] : [])] });
  const seen = new Set(), page = await browser.newPage({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 3 : 1 }); page.on('console', m => { if (['error', 'warning'].includes(m.type())) seen.size < 6 && !seen.has(m.text().slice(0, 60)) && seen.add(m.text().slice(0, 60)) && console.log('[page]', m.text().slice(0, 900)); }); let die; const failed = new Promise((_, no) => die = no); failed.catch(() => {}); page.on('pageerror', e => { console.log('[pageerror]', e.name, e.message, e.stack); die(new Error('page failed to boot')); });
  await page.goto(`${base}/?${query}`); const close = async () => { await browser.close(); server.close(); };
  try { await Promise.race([failed, page.waitForFunction(() => window.engine?.ready || document.getElementById('load')?.dataset.failed, null, { timeout: 30000 })]); if (!await page.evaluate(() => !!window.engine?.ready)) throw new Error('boot failed: ' + await page.textContent('#load')); } catch (e) { console.log(await page.textContent('#load').catch(() => '')); await close(); throw e; }
  return { page, close };
}
