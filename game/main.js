import { GPU } from '../engine/gpu.js'; import { World } from '../engine/world.js'; import { Pacer } from '../engine/pace.js';
import { Renderer } from '../engine/renderer.js'; import { clamp } from '../engine/math.js';
import { CONTROL, Course } from './course.js'; import { sculpt, buildProps, SIDE_TRAILS } from './features.js'; import { Rider } from './rider.js'; import { cinematic, CINE, Chase, Fly } from './cameras.js'; import { Sound } from './sound.js';
const $ = id => document.getElementById(id), qs = new URLSearchParams(location.search), num = (k, d) => qs.has(k) ? +qs.get(k) : d, manual = qs.has('manual');
const RIDE_START = 3900, canvas = $('view'), mobile = matchMedia('(pointer: coarse)').matches;
/** The bar tracks both jobs that run during loading: building the world and compiling shaders. */
const loading = { world: 0, shaders: 0 };
function progress(part, value, label) {
  loading[part] = Math.max(loading[part], value); if (label) $('load').firstElementChild.textContent = label;
  const p = loading.world * .7 + loading.shaders * .3; $('loadbar').firstElementChild.style.transform = `scaleX(${p})`; $('loadbar').setAttribute('aria-valuenow', Math.round(p * 100));
}
async function boot() {
  const gpu = await GPU.create(canvas), T0 = performance.now(), worldP = World.create(gpu, CONTROL, (label, value) => progress('world', value, label), { sculpt, sideTrails: SIDE_TRAILS });
  const ready = worldP.then(world => { const course = new Course(world.piste); const statics = buildProps(world, course); progress('world', 1, 'Compiling shaders'); return { world, course, statics }; });
  const R = await Renderer.create(gpu, ready, { mobile, progress: v => progress('shaders', v), budget: num('budget', 11), lod: num('lod', mobile ? 5.5 : 4.2), adaptive: !qs.has('fixed') && !manual }), { world, course } = await ready;
  let mode = qs.get('mode') ?? 'cine', t = num('t', 0), last = 0, hud = !qs.has('nohud'), paused = false, cut = true, lights = qs.has('lights'), lastCam;
  const rider = new Rider(world, course), chase = new Chase(), fly = new Fly(), keys = new Set(), inp = { x: 0, y: 0, mx: 0, my: 0 }, touch = { x: 0, brake: false, jump: false };
  // Budget pixels across both orientations. A height cap alone undersamples
  // portrait screens and can allocate excessive buffers on ultrawide monitors.
  const pixels = mobile ? 1600 * 900 : 2048 * 1152;
  const even = n => Math.max(2, Math.round(n / 2) * 2);
  let maxLines, minLines, aspect;
  const resize = lines => {
    const h = even(lines), w = even(h * aspect);
    if (R.w === w && R.h === h) return;
    canvas.width = w; canvas.height = h;
    R.resize(w, h);
  };
  const size = () => {
    aspect = innerWidth && innerHeight ? innerWidth / innerHeight : 1;
    const limit = num('res', manual ? 1080 : Math.sqrt(pixels / aspect));
    maxLines = even(manual ? limit : Math.min(limit, innerHeight * devicePixelRatio));
    minLines = Math.min(maxLines, even(540 / Math.min(1, aspect)));
    resize(maxLines);
  };
  addEventListener('resize', size); size();
  // Integrated and software GPUs start low and climb if they can, rather than opening with a slideshow.
  const info = gpu.adapter.info ?? {};
  if (!manual && !qs.has('fixed') && (info.isFallbackAdapter || /intel/i.test(info.vendor ?? '') || !gpu.timer.on)) resize(Math.max(minLines, Math.min(maxLines, 720 * Math.sqrt(16 / 9 / aspect))));
  // Returns false once there are no more pixels to give up.
  // A few late frames may cost a quarter of the lines at most. Only a truly slow GPU goes lower.
  R.onOverload = (scale = .87, severe = false) => {
    const floor = !severe ? Math.max(minLines, even(maxLines * .75)) : R.lite ? Math.min(minLines, even(minLines * .75)) : minLines;
    if (R.h <= floor) return false;
    resize(Math.max(floor, R.h * scale));
  };
  R.onHeadroom = (scale = 1.15) => { if (R.h >= maxLines) return false; resize(R.h * scale > maxLines * .94 ? maxLines : R.h * scale); return true; };
  R.lights = lights && manual ? 1 : 0; // otherwise fades in once the bulbs have compiled
  const setLights = on => { lights = on; $('lights').setAttribute('aria-pressed', on); };
  $('lights').onclick = e => { setLights(!lights); e.currentTarget.blur(); }; setLights(lights);
  const sound = new Sound(world, course);
  const setSound = on => { sound.set(on); $('sound').setAttribute('aria-pressed', on); };
  $('sound').onclick = e => { setSound(!sound.on); e.currentTarget.blur(); }; setSound(!qs.has('mute'));
  for (const n of ['pointerup', 'keydown', 'click']) addEventListener(n, () => sound.unlock());
  document.addEventListener('visibilitychange', () => sound.visible(!document.hidden));
  const setMode = m => { if (m === 'ride' && mode !== 'ride') { rider.reset(RIDE_START); chase.h = chase.y = undefined; } if (m === 'fly' && lastCam) fly.from(lastCam); if (m === 'cine') { t = 0; rider.trail.length = 0; } mode = m; cut = true; document.querySelectorAll('#modes [data-m]').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m)); $('help').textContent = { cine: 'Space pauses', ride: mobile ? 'Drag to steer, two fingers to jump' : 'A/D steer · W tuck · Shift boost · S brake · hold Space to jump · R restart', fly: 'WASD move · drag to look · Q/E down/up · Shift fast' }[m]; };
  document.querySelectorAll('#modes [data-m]').forEach(b => b.onclick = () => { setMode(b.dataset.m); b.blur(); });
  addEventListener('keydown', e => { if (e.repeat) return; keys.add(e.code); if (e.code === 'Digit1') setMode('cine'); if (e.code === 'Digit2') setMode('ride'); if (e.code === 'Digit3') setMode('fly'); if (e.code === 'KeyL' && !e.metaKey && !e.ctrlKey && !e.altKey) setLights(!lights); if (e.code === 'KeyM' && !e.metaKey && !e.ctrlKey && !e.altKey) setSound(!sound.on); if (e.code === 'KeyH') { hud = !hud; $('ui').hidden = !hud; } if (e.code === 'KeyR' && mode === 'ride') { rider.reset(RIDE_START); cut = true; } if (e.code === 'Space') { e.preventDefault(); if (mode === 'cine') paused = !paused; } });
  addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
  let px, py, sx; canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); px = e.clientX; py = e.clientY; if (e.isPrimary) sx = px; else touch.jump = true; }); canvas.addEventListener('pointermove', e => { if (!e.buttons || !e.isPrimary) return; inp.mx += e.clientX - px; inp.my += e.clientY - py; px = e.clientX; py = e.clientY; touch.x = clamp((px - sx) / 90, -1, 1); }); for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => { touch.jump = false; if (e.isPrimary) touch.x = 0; });
  const k = (...c) => c.some(c => keys.has(c)) ? 1 : 0; let acc = 0;
  const tick = dt => {
    R.lights = clamp(R.lights + (lights ? (R.bulbsReady ? dt : 0) : -dt) / 2.5, 0, 1);
    let cam; if (mode === 'cine') { if (!paused) t += dt; if (t >= CINE.length) { t = 0; cut = true; rider.trail.length = 0; } rider.follow(CINE.s0 + CINE.speed * t, paused ? 0 : dt); cam = cinematic(t, course, world); }
    else if (mode === 'ride') { const i = { x: clamp(k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + touch.x, -1, 1), tuck: k('KeyW', 'ArrowUp'), brake: k('KeyS', 'ArrowDown'), boost: k('ShiftLeft', 'ShiftRight'), jump: k('Space') || touch.jump }; const n = Math.max(1, Math.ceil(dt * 120)); for (let j = 0; j < n; j++) rider.step(dt / n, i); cam = chase.update(dt, rider, world); if (rider.hint > course.points.length - 60) { rider.reset(RIDE_START); cut = true; } }
    else { cam = fly.update(dt, { x: k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'), y: k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'), lift: k('KeyE') - k('KeyQ'), fast: k('ShiftLeft', 'ShiftRight'), mx: inp.mx, my: inp.my }, world); }
    world.solids.update(dt, (at, v) => R.moveProps(at, v));
    inp.mx = inp.my = 0; cam.time = performance.now() / 1000; cam.cut = cut; cut = false; sound.update(dt, { cam, mode, rider, moving: mode === 'ride' || (mode === 'cine' && !paused), evening: R.lights > .5 }); cam.shutterScale = dt > 0 ? clamp(1 / 60 / dt, .3, 2) : 0; lastCam = cam; R.render(cam, rider.mesh());
  };
  const fmt = n => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n ?? 0); let fps = 0, hudT = 0;
  const paint = () => { const s = R.stats, m = gpu.timer.ms, ms = R.gpuMs; $('ms').textContent = gpu.timer.on && ms ? ms.toFixed(1) : '–'; $('bar').style.width = Math.min(100, (ms ?? 0) / 16.7 * 100) + '%'; $('budget').style.left = R.opts.budget / 16.7 * 100 + '%'; $('stats').innerHTML = [['Frame rate', fps.toFixed(0) + ' fps'], ['Trees', fmt(world.treeCount)], ['Visible', fmt(s.visible)], ['Triangles', fmt(s.tris)], ['Resolution', R.w + '×' + R.h], ['Clump size', R.lod.toFixed(1) + ' px'], ...['shadow', 'cull', 'scene', 'hzb', 'taa', 'bloom', 'final'].filter(k => m[k] !== undefined && k !== 'shadow').map(k => [k, m[k].toFixed(2) + ' ms'])].map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join(''); };
  setMode(mode); t = num('t', 0); $('ui').hidden = !hud; $('load').remove();
  window.engine = { gpu, world, R, course, rider, fly, sound, ready: true, bootMs: performance.now() - T0, get mode() { return mode; }, setT: v => { t = v; cut = true; }, tick, setMode, keys, lookAt: (cam) => { cam.cut = cut; cut = false; lastCam = cam; R.render(cam, rider.mesh()); } };
  if (manual) return;
  const pacer = new Pacer(), most = R.opts.budget;
  const loop = now => { requestAnimationFrame(loop); if (gpu.lost) return; const since = pacer.tick(now - last); last = now; if (!since) return; const raw = since / 1000; R.opts.budget = pacer.budget(most); R.paced(since); if (raw > 0 && raw < 1) fps += (1 / raw - fps) * .05; tick(clamp(raw, .001, .05)); if (hud && now - hudT > 250) { hudT = now; paint(); } }; requestAnimationFrame(n => { last = n - 16; loop(n); });
}
boot().catch(e => { console.error(e); const l = $('load'); if (l) l.dataset.failed = 1, l.innerHTML = `<p></p>`, l.firstElementChild.textContent = e.message; });
