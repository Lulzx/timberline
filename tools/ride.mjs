/** Board physics checks, plus a close look at the track it leaves: node tools/ride.mjs [out dir]. */
import { open } from './browser.mjs'; import { mkdirSync } from 'node:fs';
const out = process.argv[2] ?? 'ride'; mkdirSync(out, { recursive: true }); let bad = 0; const ok = (n, c, d) => { console.log(c ? 'PASS' : 'FAIL', n, JSON.stringify(d)); bad += !c; };
const { page, close } = await open('manual&nohud&res=720&mode=ride', { w: 1280, h: 720 });
await page.evaluate(() => {
  const { rider: r, course: c, world: w } = engine, idle = { x: 0, tuck: 0, brake: 0, boost: 0, jump: false };
  window.lab = {
    /** Rides for `seconds`; steer(t, follow) returns input. follow(offset) steers along the run. */
    ride(seconds, steer, { s = 4600, speed = 12, side = 0, trees = false, hz = 120 } = {}) {
      r.reset(s); r.stamps.length = 0; r.lastStamp = null; const a = c.at(s); r.pos = [a.p[0] + a.side[0] * side, 0, a.p[2] + a.side[2] * side]; r.pos[1] = w.height(r.pos[0], r.pos[2]); r.vel = a.d.map(q => q * speed); const hit = r.collide; if (!trees) r.collide = () => {};
      const o = { top: 0, slip: 0, turned: 0, wide: 0, lean: 0, v: 0, path: [], air: 0, n: 0 }; let yaw = Math.atan2(r.vel[2], r.vel[0]);
      for (let i = 0; i < seconds * hz; i++) {
        const follow = (o = 0) => { const n = c.nearest(r.pos[0], r.pos[2], -1), a = c.at(n.i * 4 + 14), h = Math.atan2(r.vel[2], r.vel[0]), d = Math.atan2(a.p[2] + a.side[2] * o - r.pos[2], a.p[0] + a.side[0] * o - r.pos[0]) - h; return Math.max(-1, Math.min(1, Math.atan2(Math.sin(d), Math.cos(d)) * 2.5)); };
        r.step(1 / hz, { ...idle, ...steer(i / hz, follow) }); if (!r.pos.every(Number.isFinite)) { o.nan = i; break; }
        const v = Math.hypot(...r.vel), h = Math.atan2(r.vel[2], r.vel[0]); o.turned += Math.atan2(Math.sin(h - yaw), Math.cos(h - yaw)); yaw = h; o.top = Math.max(o.top, v); o.slip = Math.max(o.slip, r.slip); o.wide = Math.max(o.wide, c.nearest(r.pos[0], r.pos[2], -1).d); o.lean = Math.max(o.lean, Math.abs(r.lean)); o.air = Math.max(o.air, r.air); o.v = v; o.n++;
      }
      r.collide = hit; for (const k in o) if (typeof o[k] === 'number') o[k] = +o[k].toFixed(2); delete o.path; return o;
    },
  };
});
const run = (name, seconds, steer, opt) => page.evaluate(([s, f, o]) => lab.ride(s, eval(f), o), [seconds, steer.toString(), opt ?? {}]).then(r => (console.log('    ', name, JSON.stringify(r)), r));
const glide = await run('no input', 12, (t, f) => ({ x: f() * .7 })), tuck = await run('tuck', 12, (t, f) => ({ x: f() * .3, tuck: 1 })), boost = await run('boost', 14, (t, f) => ({ x: f(), boost: 1 }), { s: 3950 });
const right = await run('right', 1, () => ({ x: 1 })), left = await run('left', 1, () => ({ x: -1 })), tap = await run('light', 1, () => ({ x: .35 })), fast = await run('right at 30 m/s', 1, () => ({ x: 1 }), { speed: 30 }), bite = await run('right + forward', 1, () => ({ x: 1, tuck: 1 }));
const stop = await run('brake', 3, () => ({ brake: 1 }), { speed: 20 }), powder = await run('powder', 4, (t, f) => ({ x: 0 }), { side: 60 }), slow = await run('30 Hz', 1, () => ({ x: 1 }), { hz: 60 }), carve = await run('linked turns', 10, (t, f) => ({ x: Math.max(-1, Math.min(1, f() * .8 + Math.sin(t * 2.6))) }));
ok('keeps moving without input', glide.v > 6 && glide.wide < 12, glide.v); ok('tucking is faster', tuck.top > glide.top + 1.5, [glide.top, tuck.top]); ok('boost is fastest and stays on the run', boost.top > 33 && boost.top < 60 && boost.wide < 20, [boost.top, boost.wide]);
ok('steers both ways alike', right.turned > .5 && left.turned < -.5 && Math.abs(right.turned + left.turned) < .5, [right.turned, left.turned]); ok('light edge turns less', tap.turned < right.turned * .75 && tap.turned > .05, tap.turned); ok('wider turns at speed', fast.turned < right.turned, fast.turned); ok('leaning in tightens', bite.turned > right.turned * 1.05, bite.turned);
ok('brakes to a near stop', stop.v < 4, stop.v); ok('same turn at half the step rate', Math.abs(slow.turned - right.turned) < .15, [right.turned, slow.turned]); ok('leans into turns', carve.lean > .5, carve.lean); ok('no NaN', ![glide, tuck, boost, stop, powder, carve].some(r => r.nan), 0);
// Pictures: linked carves, a hard brake, powder
const shot = async (name, seconds, input, opt) => { await page.evaluate(async ([s, f, o]) => { const g = eval(f), r = engine.rider, e = engine; e.setMode('cine'); e.setMode('ride'); lab.ride(.01, () => ({}), o); const keys = { x: v => v > .15 ? ['KeyD'] : v < -.15 ? ['KeyA'] : [] }; const hit = r.collide; r.collide = () => {}; for (let i = 0; i < s * 60; i++) { const q = g(i / 60); e.keys.clear(); keys.x(q.x ?? 0).forEach(k => e.keys.add(k)); if (q.brake) e.keys.add('KeyS'); if (q.boost) e.keys.add('ShiftLeft'); e.tick(1 / 60); if (i % 4 === 0 || i > s * 60 - 12) await e.gpu.queue.onSubmittedWorkDone(); } r.collide = hit; e.keys.clear(); }, [seconds, input.toString(), opt ?? {}]); await page.screenshot({ path: `${out}/${name}.png` }); };
await shot('carve', 3.4, t => ({ x: Math.sin(t * 2.6) })); await shot('brake', 1.3, t => ({ brake: t > .5 }), { speed: 18 }); await shot('powder', 1.8, t => ({ x: Math.sin(t * 3.2) }), { side: 45, speed: 16 }); await shot('boost', 3, t => ({ boost: 1, x: Math.sin(t * 2.2) * .8 })); await shot('last', 2.2, t => ({ x: Math.sin(t * 2.6) }), { s: 4000 });
await page.evaluate(() => { const r = engine.rider, p = r.stamps.at(-30), q = r.stamps.at(-1), f = [q.x - p.x, q.z - p.z], l = Math.hypot(...f), e = [p.x - f[1] / l * 3.5 - f[0] / l * 2, 0, p.z + f[0] / l * 3.5 - f[1] / l * 2]; e[1] = engine.world.height(e[0], e[2]) + 1.9; const d = [p.x - e[0], engine.world.height(p.x, p.z) - e[1], p.z - e[2]], m = Math.hypot(...d); for (let i = 0; i < 20; i++) engine.lookAt({ eye: e, fwd: d.map(v => v / m), up: [0, 1, 0], fov: 1 }); });
await page.waitForTimeout(300); await page.screenshot({ path: `${out}/track.png` });
ok('gpu errors', !(await page.evaluate(() => engine.gpu.errors.length)), await page.evaluate(() => engine.gpu.errors.slice(0, 2))); await close(); process.exit(bad ? 1 : 0);
