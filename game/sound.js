import { V, clamp, lerp, smooth, rng } from '../engine/math.js';
import { TILE, TILES, WORLD } from '../engine/config.js';

/**
 * Everything you hear is synthesised here; there are no audio files.
 * Long noise loops are baked once, then filtered live from what the camera and rider are doing.
 */
const RATE = 48000, TAU = Math.PI * 2;

// ---- Baking ----------------------------------------------------------------

/** Scales to a known loudness so mix levels below mean the same thing for every buffer. */
function level(channels, rms) {
  let e = 0, n = 0;
  for (const c of channels) { for (const v of c) e += v * v; n += c.length; }
  const k = rms / Math.sqrt(e / n || 1);
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= k;
  return channels;
}
/** Scales to a known peak; for one-shots. */
function peak(channels, top) {
  let m = 1e-9; for (const c of channels) for (const v of c) m = Math.max(m, Math.abs(v));
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= top / m;
  return channels;
}
/** Makes a loop seamless by crossfading its overrun into its start. */
function loop(seconds, channels, make) {
  const n = Math.round(seconds * RATE), f = RATE / 2;
  return Array.from({ length: channels }, (_, c) => {
    const x = make(n + f, c), o = x.slice(0, n);
    for (let i = 0; i < f; i++) { const t = i / f * Math.PI / 2; o[i] = x[i] * Math.sin(t) + x[n + i] * Math.cos(t); }
    return o;
  });
}
const pink = R => n => {
  const o = new Float32Array(n); let a = 0, b = 0, c = 0, d = 0, e = 0;
  for (let i = 0; i < n; i++) { const w = R() * 2 - 1; a = .99886 * a + w * .0555179; b = .99332 * b + w * .0750759; c = .969 * c + w * .153852; d = .8665 * d + w * .3104856; e = .55 * e + w * .5329522; o[i] = a + b + c + d + e + w * .5362; }
  return o;
};
const brown = R => n => { const o = new Float32Array(n); let y = 0; for (let i = 0; i < n; i++) o[i] = y = y * .9985 + (R() * 2 - 1) * .05; return o; };
/** Snow under load: thousands of crystals breaking, each a tiny burst of noise. Nothing here may ring, or it sounds like dripping water. */
const grains = (R, perSecond, lo, hi) => n => {
  const o = new Float32Array(n), count = n / RATE * perSecond;
  for (let g = 0; g < count; g++) {
    const at = R() * n | 0, size = Math.min(5, Math.pow(1 - R(), -.5)), f = lo * Math.pow(hi / lo, R()) / Math.sqrt(size), k = 1 - Math.exp(-TAU * f / RATE), decay = RATE * (.0004 + .0012 * R()) * size, len = Math.min(n - at, decay * 5 | 0), gain = size / Math.sqrt(k);
    let y = 0;
    for (let i = 0; i < len; i++) { y += ((R() - .5) - y) * k; o[at + i] += gain * Math.min(1, i / 8) * Math.exp(-i / decay) * y; }
  }
  return o;
};
/** Slow random curve between 0 and 1, used to make gains flutter. */
const flutter = (R, hz) => n => { const o = new Float32Array(n), step = RATE / hz; let a = R(), b = R(), t = 0; for (let i = 0; i < n; i++) { t += 1 / step; if (t >= 1) { t--; a = b; b = Math.pow(R(), 1.6); } o[i] = a + (b - a) * t * t * (3 - 2 * t); } return o; };

/** Two-pole resonator; a bank of these rings like wood. */
function ring(x, modes) {
  const o = new Float32Array(x.length);
  for (const [f, q, g] of modes) { const r = Math.exp(-Math.PI * f / q / RATE), c = 2 * r * Math.cos(TAU * f / RATE), k = (1 - r) * g; let a = 0, b = 0; for (let i = 0; i < x.length; i++) { const y = x[i] * k + c * a - r * r * b; b = a; a = y; o[i] += y; } }
  return o;
}
function lowpass(x, cutoff) { const o = new Float32Array(x.length); let y = 0, z = 0; for (let i = 0; i < x.length; i++) { const f = typeof cutoff === 'function' ? cutoff(i / RATE) : cutoff, k = 1 - Math.exp(-TAU * f / RATE); y += (x[i] - y) * k; z += (y - z) * k; o[i] = z; } return o; }
const shape = (x, env) => { for (let i = 0; i < x.length; i++) x[i] *= env(i / RATE); return x; };
const mix = (n, ...parts) => { const o = new Float32Array(n); for (const [x, g, at = 0] of parts) { const s = at * RATE | 0; for (let i = 0; i < x.length && s + i < n; i++) o[s + i] += x[i] * g; } return o; };
const sec = s => Math.round(s * RATE);
/** Attack then exponential decay. */
const hit = (attack, decay) => t => Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / decay);

/** Board and body dropping into snow: a low thud, compressing snow, then settling spray. */
function landing(R, soft) {
  const n = sec(1.1), thud = new Float32Array(n); let ph = 0;
  for (let i = 0; i < n; i++) { const t = i / RATE; ph += TAU * (46 + 62 * Math.exp(-t / .035)) / RATE; thud[i] = Math.sin(ph) * hit(.004, .075)(t); }
  const crush = shape(lowpass(grains(R, 5200, 500, 5200)(n), soft ? 1500 : 4200), hit(.006, .1)), spray = shape(lowpass(pink(R)(n), t => 5200 * Math.exp(-t * 2.4) + 500), t => smooth(0, .07, t) * Math.exp(-t / .24)), slap = shape(lowpass(pink(R)(n), 900), hit(.003, .05)); // no resonance: a ringing board sounds like dropped timber
  peak([crush], 1); peak([spray], 1); peak([slap], 1);
  return mix(n, [thud, .42], [crush, .75], [spray, .38], [slap, soft ? .2 : .35]);
}
/** Tail of the board loading up and releasing. */
function pop(R) { const n = sec(.4), a = shape(lowpass(grains(R, 6000, 700, 6000)(n), 5000), t => smooth(0, .05, t) * Math.exp(-Math.max(0, t - .05) / .045)), b = shape(lowpass(pink(R)(n), 1400), hit(.004, .04)); peak([a], 1); peak([b], 1); return mix(n, [a, .6], [b, .4, .05]); }
/** Branch wood giving way: one crack and a few splinters. */
function snap(R) { const n = sec(.3), x = new Float32Array(n); for (let k = 0, at = 0; k < 7; k++) { const s = at * RATE | 0, g = k ? .15 + R() * .35 : 1; for (let i = 0; i < 90 && s + i < n; i++) x[s + i] += (R() * 2 - 1) * g * Math.exp(-i / 22); at += .004 + R() * .032; } const f = 600 + R() * 700, y = ring(x, [[f, 9, 5], [f * 1.83, 12, 4], [f * 3.1, 14, 3]]); return peak([mix(n, [x, .5], [y, 1])], 1)[0]; }
/** Loose snow sliding off a bough. */
function slough(R) {
  const n = sec(3), fall = shape(lowpass(pink(R)(n), t => 900 + 3400 * smooth(0, .5, t) * Math.exp(-t * .9)), t => smooth(0, .35, t) * (1 - smooth(.8, 2.6, t))), parts = [[peak([fall], 1)[0], .4]];
  return mix(n, ...parts);
}
function crash(R) { const n = sec(3.4); return mix(n, [landing(R, true), 1], [snap(R), .5, .01], [snap(R), .35, .07], [snap(R), .3, .16], [snap(R), .15, .31], [slough(R), .8, .15]); }
/** Whistled notes: [start, length, from Hz, to Hz, level]. Breath noise and small pitch wander keep them from sounding electronic. */
function whistle(R, notes, { harmonic = .02, breath = .012, attack = .03 } = {}) {
  const n = sec(Math.max(...notes.map(q => q[0] + q[1])) + .1), o = new Float32Array(n);
  for (const [at, len, a, b, g] of notes) { let ph = 0, w = 0; for (let i = 0, m = len * RATE | 0, s = at * RATE | 0; i < m; i++) { const t = i / RATE, u = i / m; w = w * .9995 + (R() - .5) * .0006; ph += TAU * lerp(a, b, u) * (1 + w * .12) / RATE; o[s + i] += g * smooth(0, attack, t) * (1 - smooth(len - attack * 1.8, len, t)) * (1 + w * 4) * (Math.sin(ph) + harmonic * Math.sin(ph * 2) + breath * (R() * 2 - 1)); } }
  return o;
}
/** Mountain chickadee song: a few clear descending whistles. */
const chickadee = R => { const f = 3900 + R() * 350, k = .83 + R() * .03; return whistle(R, [[0, .34, f * 1.01, f, .9], [.42, .2, f * k, f * k * .995, .8], [.66, .3, f * k * .995, f * k * .985, .85]]); };
/** Goldcrest: a thin, cycling, very high phrase from the crown of a conifer. */
const goldcrest = R => { const o = [], n = 5 + R() * 3 | 0; let t = 0; for (let i = 0; i < n; i++) { const g = .35 + .5 * i / n; o.push([t, .075, 6500, 7000, g], [t + .09, .06, 7500, 7100, g * .8]); t += .2; } for (let i = 0; i < 4; i++) o.push([t + i * .05, .04, 6900 - i * 420, 6300 - i * 420, .8]); return whistle(R, o, { attack: .012 }); };
/** Great horned owl, for the evening. */
const owl = R => { const f = 300 + R() * 45, h = (t, l, g) => [t, l, f * 1.02, f * .96, g]; return whistle(R, [h(0, .34, .75), h(.52, .13, .5), h(.7, .42, 1), h(1.5, .38, .8), h(2.2, .42, .75)], { harmonic: .09, breath: .03, attack: .06 }); };
/** A trunk going past close by. */
function passing(R) { const n = sec(.5); return shape(lowpass(pink(R)(n), t => 500 + 3800 * Math.exp(-(((t - .17) / .09) ** 2))), t => Math.exp(-(((t - .18) / (t < .18 ? .07 : .1)) ** 2))); }
/** Valley echo: sparse slaps off far slopes over a faint tail, dulled by snow. */
function valley(R) { const n = sec(3.2); let x = new Float32Array(n); for (let k = 0; k < 26; k++) { const t = .09 + 1.7 * R() ** 1.4, s = t * RATE | 0, g = Math.exp(-t * 1.7) * (R() < .5 ? -1 : 1); for (let i = 0; i < 700; i++) x[s + i] += g * (R() * 2 - 1) * Math.sin(Math.PI * i / 700) * .5; } for (let i = 0; i < n; i++) { const t = i / RATE; x[i] += (R() * 2 - 1) * .1 * smooth(0, .12, t) * Math.exp(-t * 1.9); } return lowpass(x, t => 3600 * Math.exp(-t * .9) + 350); }

// ---- Mixer -----------------------------------------------------------------

/** Follows a value smoothly over `tau` seconds. */
const ease = (from, to, dt, tau) => from + (to - from) * (1 - Math.exp(-dt / tau));
/** Repeatable smooth noise in 0..1 for gusts. */
const gust = (t, seed) => { const n = x => { const i = Math.floor(x), f = x - i, h = k => { const s = Math.sin((k + seed * 57.3) * 127.1) * 43758.5453; return s - Math.floor(s); }; return lerp(h(i), h(i + 1), f * f * (3 - 2 * f)); }; return n(t * .13) * .6 + n(t * .37 + 9) * .28 + n(t * 1.1 + 5) * .12; };

export class Sound {
  constructor(world, course) { Object.assign(this, { world, course, on: true, ctx: null, ready: false, time: 0, speed: 0, was: null, next: { bird: 3, slough: 11 }, passes: 0 }); }
  /** Browsers only allow audio after a click, tap or key press, so call this from one. */
  unlock() {
    if (!this.on || document.hidden) return;
    if (!this.ctx) { const C = window.AudioContext ?? window.webkitAudioContext; if (!C) return; this.attach(new C({ latencyHint: 'interactive' })).catch(e => console.error(e)); }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
  set(on) {
    this.on = on; clearTimeout(this.sleep); if (on) this.unlock(); if (!this.ctx) return;
    if (this.ready) this.master.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, .08);
    if (!on) this.sleep = setTimeout(() => this.ctx.suspend(), 500);
  }
  /** Stops the audio clock while the page is hidden. */
  visible(shown) { if (!this.ctx) return; if (shown) this.unlock(); else this.ctx.suspend(); }

  async attach(ctx) {
    this.ctx = ctx; this.ready = false; const R = rng(91), B = this.buffers = {};
    const put = (k, ch) => { const b = ctx.createBuffer(ch.length, ch[0].length, RATE); ch.forEach((c, i) => b.copyToChannel(c, i)); (B[k] ??= []).push(b); };
    const jobs = [
      () => put('pink', level(loop(9, 2, pink(R)), .1)), () => put('brown', level(loop(11, 2, brown(R)), .1)),
      () => put('crisp', level(loop(5, 2, grains(R, 1500, 1800, 8500)), .1)), () => put('crunch', level(loop(6, 2, grains(R, 420, 500, 3600)), .1)),
      () => put('flutter', loop(7, 2, flutter(R, 13))), () => put('valley', [valley(R), valley(R)]),
      ...[0, 1, 2].flatMap(() => [() => put('land', peak([landing(R, false)], .9)), () => put('soft', peak([landing(R, true)], .9)), () => put('pop', peak([pop(R)], .8)), () => put('slough', peak([slough(R)], .8)), () => put('bird', peak([chickadee(R)], .8)), () => put('bird', peak([goldcrest(R)], .5)), () => put('owl', peak([owl(R)], .8)), () => put('pass', peak([passing(R)], .8))]),
      () => put('crash', peak([crash(R)], .95)), () => put('crash', peak([crash(R)], .95)),
      // What he can hit. Damped and noisy, since a clear ring reads as a dropped plank
      () => put('steel', peak([shape(ring(pink(R)(sec(.9)), [[310, 14, 3], [742, 18, 3], [1310, 20, 2], [2240, 22, 1.5]]), hit(.001, .14))], .9)),
      () => put('stone', peak([mix(sec(.5), [peak([shape(lowpass(brown(R)(sec(.5)), 420), hit(.002, .05))], 1)[0], .8], [peak([shape(lowpass(grains(R, 5000, 700, 5000)(sec(.5)), 3800), hit(.001, .045))], 1)[0], .6])], .9)),
      () => put('flex', peak([mix(sec(.6), [peak([shape(lowpass(pink(R)(sec(.6)), 3200), hit(.001, .022))], 1)[0], 1], [shape(lowpass(pink(R)(sec(.6)), 1500), t => .5 * Math.exp(-t / .16) * Math.max(0, Math.sin(t * 95))), .8])], .8)),
      () => put('net', peak([shape(lowpass(grains(R, 1400, 400, 3000)(sec(.7)), 2600), t => smooth(0, .03, t) * Math.exp(-t / .16))], .8)),
      () => put('knock', peak([shape(ring(pink(R)(sec(.5)), [[165, 2.5, 4], [390, 3, 3], [820, 3, 2]]), hit(.002, .04))], .9)),
    ];
    for (const job of jobs) { job(); await new Promise(r => setTimeout(r)); } // a slice at a time, so frames keep coming
    this.wire(); this.ready = true;
  }

  wire() {
    const c = this.ctx, B = this.buffers, node = (type, set = {}) => { const n = c['create' + type](); for (const [k, v] of Object.entries(set)) n[k] instanceof AudioParam ? n[k].value = v : n[k] = v; return n; };
    const chain = (...n) => { n.reduce((a, b) => (a.connect(b), b)); return n.at(-1); };
    const filter = (type, frequency, Q = .7, gain = 0) => node('BiquadFilter', { type, frequency, Q, gain });
    const source = (k, rate = 1, offset = 0) => { const s = node('BufferSource', { buffer: B[k][0], loop: true, playbackRate: rate }); s.start(0, offset); return s; };
    this.node = node; this.filter = filter; this.chain = chain;
    this.master = node('Gain', { gain: 0 }); const limiter = node('DynamicsCompressor', { threshold: -9, knee: 8, ratio: 14, attack: .003, release: .18 }); chain(this.master, limiter, c.destination); this.master.gain.setTargetAtTime(this.on ? 1 : 0, c.currentTime, .5);
    this.echo = node('Gain', { gain: .5 }); chain(this.echo, node('Convolver', { buffer: B.valley[0] }), this.master);
    this.boardPan = node('StereoPanner'); this.board = filter('lowpass', 18000); chain(this.board, this.boardPan, this.master); this.boardEcho = node('Gain', { gain: .06 }); chain(this.boardPan, this.boardEcho, this.echo);
    // Each layer is a loop, its filters and a gain that update() drives
    const layers = this.layers = {}, layer = (name, src, filters, out = this.master, wobble = 0) => {
      const gain = node('Gain', { gain: 0 }), last = chain(src, ...filters);
      if (wobble) { const m = node('Gain', { gain: 1 - wobble }), d = node('Gain', { gain: wobble * 2 }); chain(source('flutter', .7 + Math.random() * .6, Math.random() * 6), d); d.connect(m.gain); chain(last, m, gain, out); } else chain(last, gain, out);
      return layers[name] = { src, filters, gain: gain.gain, f: filters[0]?.frequency, rate: src.playbackRate };
    };
    layer('rumble', source('brown'), [filter('lowpass', 130)]);
    layer('air', source('pink', .8, 2), [filter('bandpass', 380, .55)]);
    layer('moan', source('pink', 1, 5), [filter('bandpass', 520, 1.6)]);
    for (const [k, pan, at] of [['needlesL', -.7, 1], ['needlesR', .7, 6]]) { const p = node('StereoPanner', { pan }); p.connect(this.master); layer(k, source('pink', 1.1, at), [filter('bandpass', 1700, .5), filter('highpass', 500), filter('lowpass', 5200)], p); }
    layer('ears', source('pink', .9, 3), [filter('lowpass', 600), filter('highpass', 70)], this.master, .45);
    layer('buffet', source('brown', 1.3, 4), [filter('lowpass', 190)], this.master, .7);
    layer('glide', source('crisp'), [filter('bandpass', 3600, .45)], this.board, .15);
    layer('hiss', source('pink', 1.2, 7), [filter('highpass', 1700), filter('lowpass', 7000)], this.board, .2);
    layer('base', source('crunch', .8), [filter('lowpass', 900)], this.board, .25);
    layer('carve', source('crisp', .7, 2), [filter('bandpass', 1700, .6)], this.board, .35);
    layer('edge', source('pink', 1, 8), [filter('bandpass', 1250, .8)], this.board, .4);
    layer('powder', source('pink', .7, 1), [filter('lowpass', 850), filter('highpass', 110)], this.board, .3);
    const log = layer('rail', source('pink', 1, 4), [filter('highpass', 120)], this.board, .3); // a log ringing under the board
    log.filters[0].disconnect(); const body = node('Gain'); for (const [f, q, g] of [[210, 6, 1], [470, 8, .9], [930, 9, .6], [2300, 1.2, .35]]) chain(log.filters[0], filter('bandpass', f, q), node('Gain', { gain: g * Math.sqrt(q) }), body); const out = this.railGain = node('Gain', { gain: 0 }); chain(body, out, this.board); log.gain = out.gain;
  }

  /** Plays a baked one-shot. `at` places it in the world; without it, it comes from the board. */
  play(name, { gain = 1, rate = 1, at, echo = .15, pan = 0 } = {}) {
    const c = this.ctx, list = this.buffers[name], s = this.node('BufferSource', { buffer: list[Math.random() * list.length | 0], playbackRate: rate * (.95 + Math.random() * .1) }), g = this.node('Gain', { gain }), send = this.node('Gain', { gain: echo * gain }), nodes = [s, g, send];
    if (at) { const h = this.hear(at), p = this.node('StereoPanner', { pan: h.pan }), f = this.filter('lowpass', h.tone); g.gain.value = gain * h.gain; send.gain.value = gain * echo * Math.sqrt(h.gain); this.chain(s, f, g, p, this.master); f.connect(send); nodes.push(p, f); }
    else if (pan) { const p = this.node('StereoPanner', { pan }); this.chain(s, g, p, this.master); s.connect(send); nodes.push(p); }
    else { this.chain(s, g, this.board); s.connect(send); send.gain.value *= this.boardLevel ?? 1; }
    send.connect(this.echo); s.onended = () => nodes.forEach(n => n.disconnect()); s.start(c.currentTime);
  }
  /** Direction, loudness and dulling of a point as heard from the camera. */
  hear(p) { const d = V.sub(p, this.eye), r = V.len(d) || 1; return { pan: clamp(V.dot(d, this.right) / r, -1, 1) * .8 * smooth(0, 4, r), gain: 7 / Math.max(7, r), tone: clamp(19000 * Math.exp(-r / 160), 500, 19000), r }; }
  /** 0 on open snow to 1 in thick forest, from real tree counts. */
  forest(x, z) { const w = this.world.tileTrees; if (!w) return 0; const gx = clamp((x + WORLD / 2) / TILE - .5, 0, TILES - 1.001), gz = clamp((z + WORLD / 2) / TILE - .5, 0, TILES - 1.001), i = gx | 0, j = gz | 0, k = j * TILES + i; return clamp(lerp(lerp(w[k], w[k + 1], gx - i), lerp(w[k + TILES], w[k + TILES + 1], gx - i), gz - j) / 220, 0, 1); }

  update(dt, { cam, mode, rider, moving, evening }) {
    const prev = this.eye; this.eye = [...cam.eye]; this.right = V.norm(V.cross(cam.fwd, cam.up)); if (!this.ready) { this.was = null; return; }
    this.time += dt; const T = this.time, L = this.layers, now = this.ctx.currentTime, set = (p, v, tau = .06) => p.setTargetAtTime(v, now, tau);
    const jump = !prev || cam.cut || dt <= 0; if (!jump) this.speed = ease(this.speed, Math.min(300, V.len(V.sub(this.eye, prev)) / dt), dt, .15);
    const ground = this.world.height(this.eye[0], this.eye[2]), above = Math.max(0, this.eye[1] - ground), trees = this.forest(this.eye[0], this.eye[2]), near = Math.exp(-above / 70);
    this.trees = ease(this.trees ?? trees, trees * near, dt, .4);
    // Wind: stronger up high, sheltered among trees, and gusting. Your own speed adds rush in the ears.
    const g = gust(T, 1), high = smooth(10, 320, above), wind = (.3 + .7 * high) * (1 - .35 * this.trees) * (.45 + 1.1 * g), own = mode === 'cine' ? clamp(this.speed / 33, 0, 1.6) * .3 : mode === 'ride' ? clamp(V.len(rider.vel) / 42, 0, 1.2) : clamp(Math.log1p(this.speed / 14) / 2.6, 0, 1.15);
    set(L.rumble.gain, .55 * wind + .25 * own, .25); set(L.air.gain, .62 * wind, .25); set(L.air.f, 260 + 420 * g + 180 * high, .3);
    const m = 430 + 330 * gust(T * 1.4, 4); set(L.moan.gain, .4 * wind * smooth(.42, .8, g) * (.25 + high), .3); for (const f of L.moan.filters) set(f.frequency, m, .3);
    for (const [k, s] of [['needlesL', 2], ['needlesR', 3]]) { const q = gust(T + .4 * s, s); set(L[k].gain, this.trees * (.1 + 1.05 * q * q), .2); set(L[k].f, 1150 + 1500 * q, .25); }
    set(L.ears.gain, 1.05 * own ** 1.6); set(L.ears.f, 320 + 2300 * own ** 1.3); set(L.buffet.gain, .95 * own ** 2);
    this.ride(dt, { set, L, rider, mode, moving, jump }); this.life(dt, { mode, evening, above });
  }

  /** The board: gliding, carving, skidding, powder, log rails, and what happens when it leaves the snow. */
  ride(dt, { set, L, rider: r, mode, moving, jump }) {
    const at = this.hear(r.pos), audible = mode === 'fly' ? 0 : 1, v = V.len(r.vel), k = clamp(v / 32, 0, 1.6), was = this.was, crashed = r.crash > 0, down = moving && !crashed && !r.grind && r.air < .05, powder = this.powder = r.powder;
    this.boardLevel = audible * at.gain; const on = (down ? 1 : 0) * audible * at.gain, edge = clamp((r.slip ?? 0) / 7 + Math.abs(r.lean) * .55 + (r.braking ? .8 : 0), 0, 1.3) * clamp(v / 14, 0, 1.3), groomed = 1 - powder;
    set(this.boardPan.pan, at.pan); set(this.board.frequency, at.tone); set(this.boardEcho.gain, .05);
    set(L.glide.gain, on * groomed * .5 * k ** .8, .035); set(L.glide.rate, .65 + .5 * k); set(L.glide.f, 2300 + 1900 * k);
    set(L.hiss.gain, on * (groomed * .3 + powder * .1) * k ** 1.3, .035); set(L.base.gain, on * .75 * Math.min(1, k * 1.6) * (.6 + powder * .5), .035); set(L.base.rate, .55 + .6 * k);
    set(L.carve.gain, on * edge * (.8 - .45 * powder), .04); set(L.carve.f, 1150 + 900 * k); set(L.carve.rate, .55 + .35 * k); set(L.edge.gain, on * edge * edge * .75 * groomed, .04); set(L.edge.f, 850 + 700 * k);
    set(L.powder.gain, on * powder * (.5 * k + .6 * edge), .05); set(L.powder.f, 500 + 800 * k);
    set(L.rail.gain, r.grind && moving && !crashed ? audible * at.gain * (.35 + .5 * k) : 0, .015);
    if (was && moving && !jump && audible && was.mode === mode && Math.hypot(r.pos[0] - was.pos[0], r.pos[2] - was.pos[2]) < 15) {
      const hit = r.impact; if (hit && (this.struck ?? 0) < this.time) { this.play({ tree: 'soft', wood: 'knock' }[hit.kind] ?? hit.kind, { gain: .25 + .85 * hit.force, rate: 1.1 - .2 * hit.force, echo: .1 + .2 * hit.force }); this.struck = this.time + .09; }
      if (crashed && !was.crashed) { if (hit?.kind === 'tree') this.play('crash', { gain: 1.1, echo: .35 }); else { this.play('soft', { gain: 1, rate: .9, echo: .3 }); this.play('slough', { gain: .45, echo: .1 }); } }
      else if (!crashed && !was.crashed) {
        if (r.grind && !was.grind) this.play('knock', { gain: .4, echo: .08 });
        if (was.pressed && !r.wasJump && (r.air > 0 || r.vel[1] > was.vel[1] + 2)) this.play('pop', { gain: .6 });
        if (was.air > .28 && r.air < was.air && !r.grind) { const drop = clamp(-V.dot(was.vel, this.world.normal(r.pos[0], r.pos[2])) / 9, .12, 1); this.play(powder > .5 ? 'soft' : 'land', { gain: .3 + .75 * drop, rate: 1.15 - .25 * drop, echo: .12 + .2 * drop }); }
        if (mode === 'ride') this.brush(r, was);
      }
    }
    r.impact = null; this.was = { pos: [...r.pos], vel: [...r.vel], air: r.air, grind: r.grind, crashed, pressed: r.wasJump, mode };
  }
  /** Air rushing past trunks the rider only just misses. */
  brush(r, was) {
    const h = V.norm([r.vel[0], 0, r.vel[2]]), v = V.len(r.vel); if (v < 8 || this.time < this.passes) return;
    for (const t of r.near ?? []) { const x = t[0] - r.pos[0], z = t[1] - r.pos[2], side = z * h[0] - x * h[2]; if (Math.abs(side) > 6 || x * h[0] + z * h[2] > 0 || (t[0] - was.pos[0]) * h[0] + (t[1] - was.pos[2]) * h[2] <= 0) continue; this.play('pass', { gain: .5 * clamp(v / 30, .2, 1.2) * (1 - Math.abs(side) / 7), rate: .75 + v / 60, pan: clamp(side / 3, -1, 1) * .85, echo: .02 }); this.passes = this.time + .07; return; }
  }
  /** Birds and falling snow, placed in the forest around you. */
  life(dt, { mode, evening, above }) {
    const n = this.next, close = smooth(130, 25, above) * smooth(.12, .5, this.trees), spot = (near, far, up) => { const a = Math.random() * TAU, r = lerp(near, far, Math.random()), x = this.eye[0] + Math.cos(a) * r, z = this.eye[2] + Math.sin(a) * r; return [x, this.world.height(x, z) + up, z]; };
    const busy = mode === 'ride' ? .45 : 1, quiet = clamp(1 - this.speed / 90, 0, 1), due = (k, lo, hi) => { n[k] -= dt * close * busy; if (n[k] > 0) return false; n[k] = lerp(lo, hi, Math.random()); return quiet > .2; };
    if (due('bird', evening ? 16 : 5, evening ? 38 : 17)) { const at = spot(14, 70, 11); if (this.forest(at[0], at[2]) > .15) this.play(evening ? 'owl' : 'bird', { at, gain: (evening ? .26 : .3) * quiet, echo: evening ? .55 : .3 }); }
    if (due('slough', 14, 40)) this.play('slough', { at: spot(8, 32, 3), gain: .5 * quiet, echo: .08 });
  }
}
