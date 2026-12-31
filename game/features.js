import { HRES, CELL, WORLD } from '../engine/config.js';
import { V, clamp, lerp, smooth, rng } from '../engine/math.js';
import { Course } from './course.js';
import { Solids } from './solids.js';

/** Line the scripted rider takes across the run; the first kicker sits on it. */
export const riderLine = s => 7 * Math.sin(s / 34) + 4 * Math.sin(s / 77 + 1);
/** Everything built into the run, in run space: s = metres along, v = metres right of centre. */
export const KICKERS = [{ s: 4085, v: riderLine(4085), h: 2.7 }, { s: 4420, v: -6, h: 2.4 }, { s: 4440, v: 7, h: 3.2 }, { s: 4840, v: 0, h: 3.4 }, { s: 5200, v: -14, h: 3 }, { s: 5760, v: 12, h: 3.6 }, { s: 6150, v: -8, h: 3 }, { s: 7060, v: 0, h: 3.8 }, { s: 7900, v: 4, h: 3.2 }, { s: 8700, v: -3, h: 3.6 }].map(k => ({ w: 3.6, L: 15, ...k }));
const PIPE = [6420, 6860], MOGULS = [7250, 7560], ROLLERS = [[4560, 4760], [8150, 8380]];
export const RAILS = [{ s: 4225, v: 6, L: 16 }, { s: 4300, v: -7, L: 20 }, { s: 5010, v: 9, L: 18 }, { s: 5120, v: 3, L: 14 }, { s: 5900, v: -14, L: 22 }, { s: 6010, v: 4, L: 18 }, { s: 7700, v: 5, L: 20 }];
export const SIDE_TRAIL = [[-230, 275], [-340, 185], [-480, 110], [-610, -40], [-600, -250], [-420, -380], [-300, -520], [-250, -625]];
/** Follows the east peak's flank between two angles, dropping from h0 to h1 metres above the valley floor. */
const ledge = (a0, a1, h0, h1) => w => { const f = w.height(-300, 260), o = []; for (let i = 0; i <= 12; i++) { const t = i / 12, a = lerp(a0, a1, t), y = f + lerp(h0, h1, t); let r = 1250; while (r > 80 && w.height(1640 + Math.cos(a) * r, 60 + Math.sin(a) * r) < y) r -= 4; o.push([1640 + Math.cos(a) * r, 60 + Math.sin(a) * r]); } return o; };
export const SIDE_TRAILS = [{ path: SIDE_TRAIL }, { path: ledge(1.75, 3.45, 430, 120), width: 11, stand: true }, { path: ledge(2.1, 2.95, 640, 560), width: 8, stand: true }];
const LIFT = [[60, 110], [-118, -215]], VILLAGE = { s0: 4470, s1: 4760 }, ARCH = 3935;

/** Sculpts the features into the heightfield before it is uploaded. */
export function sculpt(world, piste, track) {
  const { heights, pisteMask } = world, bell = (s, [a, b], r = 30) => smooth(a, a + r, s) * (1 - smooth(b - r, b, s));
  for (const { start, values } of track) for (let j = 0, k = start; j < values.length; j += 3, k++) {
    const dist = values[j];
    if (dist >= 110) continue;
    const near = values[j + 1], s = near * 4, v = values[j + 2], av = Math.abs(v);
    const hw = piste.half[Math.min(piste.half.length - 1, near | 0)];
    const o = v - hw;
    if (s > VILLAGE.s0 - 25 && s < VILLAGE.s1 + 15 && o > 0 && o < 52 &&
        Math.abs((k % HRES) * CELL - WORLD / 2) <= 1300 && Math.abs(Math.floor(k / HRES) * CELL - WORLD / 2) <= 1300) {
      pisteMask[k] = Math.max(pisteMask[k], o < 14 ? .7 : .34);
    }
    if (dist > 75) continue;
    let d = 0;
    for (const q of KICKERS) { const u = (s - q.s + q.L) / q.L; if (u > 0 && u <= 1) d += q.h * Math.pow(u, 1.8) * (1 - smooth(q.w, q.w + 2.6, Math.abs(v - q.v))); }
    const p = bell(s, PIPE, 40); if (p) { const x = av / hw; d += p * (6.5 * Math.pow(clamp((x - .38) / .62, 0, 1), 2) * (1 - smooth(1.12, 1.7, x)) - 1.6 * (1 - smooth(.3, .7, x))); }
    const m = bell(s, MOGULS); if (m) d += m * 1.05 * Math.sin(s * .52 + Math.sin(v * .31)) * Math.sin(v * .62) * (1 - smooth(hw - 6, hw, av));
    for (const r of ROLLERS) { const q = bell(s, r); if (q) d += q * 1.15 * (Math.sin((s - r[0]) * .19) + 1) * .5 * (1 - smooth(hw - 5, hw + 4, av)); }
    heights[k] += d;
  }
  // Only scan the lift segment's padded bounding rectangle.
  const [a, b] = LIFT, L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
  const grid = x => clamp(Math.floor((x + WORLD / 2) / CELL), 0, HRES - 1);
  const pad = Math.hypot(14, 12);
  for (let z = grid(Math.min(a[1], b[1]) - pad); z <= grid(Math.max(a[1], b[1]) + pad); z++) {
    for (let x = grid(Math.min(a[0], b[0]) - pad); x <= grid(Math.max(a[0], b[0]) + pad); x++) {
      const dx = x * CELL - WORLD / 2 - a[0], dz = z * CELL - WORLD / 2 - a[1];
      const t = dx * ux + dz * uz, e = Math.abs(dx * uz - dz * ux), k = z * HRES + x;
      if (t > -14 && t < L + 14 && e < 12) pisteMask[k] = Math.max(pisteMask[k], .7);
    }
  }
  // Level, treeless pads for buildings and pylons
  const course = new Course(piste); world.cabins = cabinSites(course); world.pylons = pylonSites();
  for (const p of [...world.cabins.map(c => ({ ...c, r: 13 })), ...world.pylons.map(p => ({ ...p, r: 4 }))]) {
    const y = world.height(p.x, p.z), r = Math.ceil(p.r * 1.8 / CELL), cx = Math.round((p.x + WORLD / 2) / CELL), cz = Math.round((p.z + WORLD / 2) / CELL);
    for (let z = cz - r; z <= cz + r; z++) for (let x = cx - r; x <= cx + r; x++) { const k = z * HRES + x, d = Math.hypot(x * CELL - WORLD / 2 - p.x, z * CELL - WORLD / 2 - p.z), b = 1 - smooth(p.r * .8, p.r * 1.8, d); heights[k] = lerp(heights[k], y, b); if (d < p.r * 1.35) pisteMask[k] = Math.max(pisteMask[k], .7); }
  }
}
function cabinSites(c) { const R = rng(31), o = []; for (let s = VILLAGE.s0, i = 0; s < VILLAGE.s1; s += 33, i++) { const a = c.at(s), v = (a.half + 17 + (i % 2) * 27 + R() * 5), p = V.add(a.p, V.mul(a.side, v)); o.push({ x: p[0], z: p[2], yaw: Math.atan2(a.side[2], a.side[0]) + (R() - .5) * .5, k: .85 + R() * .4 }); } return o; }
function pylonSites() { const [a, b] = LIFT, n = 6; return Array.from({ length: n }, (_, i) => ({ x: lerp(a[0], b[0], i / (n - 1)), z: lerp(a[1], b[1], i / (n - 1)) })); }

const WOOD = [.13, .075, .045], DARK = [.05, .035, .03], STEEL = [.16, .17, .19], WHITE = [.8, .8, .82], RED = [.75, .03, .05], BLUE = [.03, .14, .6], ORANGE = [.95, .25, .03], ROCK = [.07, .072, .082], LIGHT = [1, .62, .26];
/** Vertex soup: position, normal, colour, material (0 plain, 1 gathers snow on top, 2 glows). */
class Mesh {
  v = []; tri(a, b, c, col, m = 0, n = V.norm(V.cross(V.sub(b, a), V.sub(c, a)))) { for (const p of [a, b, c]) this.v.push(...p, ...n, ...col, m); }
  quad(a, b, c, d, col, m) { this.tri(a, b, c, col, m); this.tri(a, c, d, col, m); }
  /** Oriented box from centre, axes and half sizes. */
  box(c, X, Y, Z, h, col, m = 0) { const p = (x, y, z) => V.add(c, V.add(V.mul(X, x * h[0]), V.add(V.mul(Y, y * h[1]), V.mul(Z, z * h[2])))); const q = (...i) => this.quad(...i.map(([x, y, z]) => p(x, y, z)), col, m); q([-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]); q([1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]); q([1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]); q([-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]); q([-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]); }
  tube(a, b, ra, rb, col, m = 0, n = 6) { const ax = V.norm(V.sub(b, a)), p = V.norm(V.cross(Math.abs(ax[1]) < .9 ? [0, 1, 0] : [1, 0, 0], ax)), q = V.cross(ax, p), at = (c, r, i) => V.add(c, V.add(V.mul(p, Math.cos(i / n * 6.2832) * r), V.mul(q, Math.sin(i / n * 6.2832) * r))); for (let i = 0; i < n; i++) this.quad(at(a, ra, i), at(a, ra, i + 1), at(b, rb, i + 1), at(b, rb, i), col, m); }
  rock(c, r, R) { const N = 9, M = 6, ph = R() * 9, P = (i, j) => { const t = (i % N) / N * 6.2832, u = j / M * Math.PI, k = r * (.78 + .2 * Math.sin(t * 2 + ph + u) + .16 * Math.sin(t * 3 + ph * 2 - u * 3)); return [c[0] + Math.cos(t) * Math.sin(u) * k * 1.15, c[1] + Math.cos(u) * k * .8, c[2] + Math.sin(t) * Math.sin(u) * k]; }; for (let j = 0; j < M; j++) for (let i = 0; i < N; i++) this.quad(P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), ROCK, 1); }
}
const UP = [0, 1, 0];
export function buildProps(world, course) {
  const M = new Mesh(), R = rng(77), g = (x, z, y = 0) => [x, world.height(x, z) + y, z], on = (s, v, y = 0) => { const a = course.at(s), p = V.add(a.p, V.mul(a.side, v)); return g(p[0], p[2], y); }, flat = a => a.d;
  const solid = world.solids = new Solids();
  /** Draws something that bends when hit, and remembers which vertices belong to it. */
  const flexible = (o, draw) => { o.offset = M.v.length; draw(); o.mesh = new Float32Array(M.v.slice(o.offset)); };
  // Start arch
  { const a = course.at(ARCH), w = a.half - 1, l = on(ARCH, -w), r = on(ARCH, w), h = Math.max(l[1], r[1]) + 7.5; for (const p of [l, r]) { solid.box('wood', p, a.side, a.d, .55, .55, p[1] - 1, h); M.box([p[0], (p[1] + h) / 2, p[2]], a.side, UP, a.d, [.55, (h - p[1]) / 2 + .6, .55], RED); M.box([p[0], h + .8, p[2]], a.side, UP, a.d, [.75, .2, .75], WHITE, 1); }
    const n = 16; for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) M.box(V.add(V.lerp([l[0], h - .9 + j * 1.1, l[2]], [r[0], h - .9 + j * 1.1, r[2]], (i + .5) / n), [0, 0, 0]), a.side, UP, a.d, [w / n, .55, .25], (i + j) % 2 ? WHITE : DARK); }
  // Slalom gates
  for (let s = 4130, i = 0; s < 9400; s += i % 7 === 6 ? 150 : 46, i++) { if (s > PIPE[0] - 40 && s < PIPE[1] + 20 || KICKERS.some(k => Math.abs(k.s - 5 - s) < 24)) continue; const a = course.at(s), side = i % 2 ? 1 : -1, v = side * a.half * .5, col = i % 2 ? RED : BLUE; flexible(solid.wall('flex', on(s, v), on(s, v + side * 2.4), .05, 2.1), () => { for (const e of [0, 1]) { const p = on(s, v + side * e * 2.4); M.tube(p, V.add(p, [0, 2.1, 0]), .035, .03, col, 0, 5); } const p = on(s, v + side * 1.2, 1.45); M.box(p, a.side, UP, a.d, [1.17, .42, .02], col); M.box(V.add(p, [0, .02, 0]), a.side, UP, a.d, [.8, .09, .028], WHITE); }); }
  // Kicker lips: dyed edge, side flags
  for (const k of KICKERS) { const a = course.at(k.s), n = 6, w = k.w + .6; for (let i = 0; i < n; i++) { const v0 = k.v - w + 2 * w * i / n, v1 = v0 + 2 * w / n, p = V.lerp(on(k.s - 1.5, v0, .06), on(k.s - 1.5, v1, .06), .5); M.box(p, a.side, UP, a.d, [w / n, .05, .16], BLUE); } for (const e of [-1, 1]) { const p = on(k.s - 1.5, k.v + e * (k.w + 1.6)); flexible(solid.pole('flex', p, .05, 2.6), () => { M.tube(p, V.add(p, [0, 2.6, 0]), .04, .035, STEEL, 0, 5); M.box(V.add(p, V.add([0, 2.1, 0], V.mul(a.d, -.55))), a.d, UP, a.side, [.55, .4, .02], ORANGE); }); } }
  // Log rails on trestles
  world.rails = RAILS.map(q => { const a = on(q.s, q.v, 1), b = on(q.s + q.L, q.v, 1.15), ax = course.at(q.s + q.L / 2); solid.wall('wood', a, b, .16, -.6); M.tube(a, b, .17, .15, WOOD, 1, 8); for (let i = 0; i <= 3; i++) { const p = V.lerp(a, b, .06 + i * .29), f = g(p[0], p[2]); for (const e of [-1, 1]) M.tube(V.add(f, V.mul(ax.side, e * .5)), p, .07, .07, DARK, 1, 5); } return { a: V.add(a, [0, .17, 0]), b: V.add(b, [0, .15, 0]) }; });
  // Safety nets around the outside of tight bends
  for (let i = 60; i < course.points.length - 60; i++) { const t0 = course.tan[i - 14], t1 = course.tan[i + 14], c = t0[0] * t1[1] - t0[1] * t1[0]; if (Math.abs(c) < .16) continue; const s = i * 4, o = -Math.sign(c); if (o > 0 && s > VILLAGE.s0 - 30 && s < VILLAGE.s1 + 30) continue; const v = o * (course.at(s).half + 3), v2 = o * (course.at(s + 4).half + 3), p = on(s, v), q = on(s + 4, v2); solid.wall('net', p, q, .06, 1.9); M.tube(p, V.add(p, [0, 1.9, 0]), .05, .05, STEEL, 0, 5); for (let j = 0; j < 6; j++) { const y = .25 + j * .3; M.quad(V.add(p, [0, y, 0]), V.add(q, [0, y, 0]), V.add(q, [0, y + .11, 0]), V.add(p, [0, y + .11, 0]), ORANGE); } }
  // Village: gabled cabins with deep snow roofs and lit windows
  for (const c of world.cabins) { const k = c.k, X = [Math.cos(c.yaw), 0, Math.sin(c.yaw)], Z = [-X[2], 0, X[0]], o = g(c.x, c.z), at = (x, y, z) => V.add(o, V.add(V.mul(X, x * k), V.add([0, y * k, 0], V.mul(Z, z * k)))); const bx = (x, y, z, a, b, d, col, m) => M.box(at(x, y, z), X, UP, Z, [a * k, b * k, d * k], col, m);
    solid.box('wood', o, X, Z, 5.2 * k, 4.2 * k, o[1] - 2, o[1] + 6.2 * k); solid.box('wood', at(-6.1, 0, 0), X, Z, 1.4 * k, 3.4 * k, o[1] - 2, o[1] + k);
    bx(0, .3, 0, 5.2, .8, 4.2, ROCK, 1); bx(0, 2.6, 0, 4.7, 1.7, 3.7, WOOD); for (const z of [-3.72, 3.72]) for (let y = 1.2; y < 4.2; y += .55) bx(0, y, z, 4.75, .05, .04, DARK); for (const x of [-4.7, 4.7]) { M.tri(at(x, 4.2, -3.7), at(x, 4.2, 3.7), at(x, 7.6, 0), WOOD); }
    for (const e of [-1, 1]) for (const [off, th, col, over] of [[0, .16, DARK, 0], [.42, .3, WHITE, .1]]) { const sl = V.norm([0, -3.4, e * 3.7]), d = V.add([0, sl[1], 0], V.mul(Z, sl[2])), n = V.norm(V.add([0, 3.7, 0], V.mul(Z, e * 3.4))), m = V.add(at(0, 5.75, e * 2.05), V.mul(n, off * k)); M.box(m, X, n, d, [(5.6 + over) * k, th * k, (3.0 + over) * k], col, 0); }
    for (const z of [-3.76, 3.76]) for (const x of [-2.9, 0, 2.9]) { bx(x, 2.7, z, .75, .7, .03, LIGHT, 2); bx(x, 2.7, z * 1.004, .05, .7, .05, DARK); bx(x, 2.7, z * 1.004, .75, .05, .05, DARK); } for (const x of [-4.76, 4.76]) { bx(x, 5.3, 0, .03, .55, .55, LIGHT, 2); bx(x, 2.6, 1.8, .03, .7, .7, LIGHT, 2); bx(x, 2.1, -1.2, .05, 1.15, .6, DARK); }
    bx(2.6, 7.2, 1.1, .5, 1.5, .5, ROCK, 1); bx(-6.1, .9, 0, 1.4, .1, 3.4, WOOD, 1); }
  for (let s = VILLAGE.s0 - 10; s < VILLAGE.s1 + 20; s += 27) { const p = on(s, course.at(s).half + 5); solid.pole('wood', p, .07, 5); M.tube(p, V.add(p, [0, 4.6, 0]), .07, .05, DARK, 0, 5); M.box(V.add(p, [0, 4.8, 0]), [1, 0, 0], UP, [0, 0, 1], [.2, .24, .2], LIGHT, 2); M.box(V.add(p, [0, 5.12, 0]), [1, 0, 0], UP, [0, 0, 1], [.32, .08, .32], WHITE, 1); }
  // Chairlift
  { const P = world.pylons.map(p => g(p.x, p.z)), H = 25, d = V.norm([LIFT[1][0] - LIFT[0][0], 0, LIFT[1][1] - LIFT[0][1]]), e = [-d[2], 0, d[0]]; P.forEach(p => { solid.pole('steel', p, .55, H); M.tube(V.add(p, [0, -1, 0]), V.add(p, [0, H, 0]), .55, .34, STEEL, 0, 8); M.box(V.add(p, [0, H, 0]), e, UP, d, [3.3, .22, .3], STEEL, 1); for (const q of [-3, 3]) M.box(V.add(p, V.add([0, H - .35, 0], V.mul(e, q))), d, UP, e, [1.5, .14, .12], DARK); });
    for (let i = 0; i < P.length - 1; i++) for (const q of [-3, 3]) { const a = V.add(P[i], V.add([0, H - .5, 0], V.mul(e, q))), b = V.add(P[i + 1], V.add([0, H - .5, 0], V.mul(e, q))), at = t => V.add(V.lerp(a, b, t), [0, -4 * 2.4 * t * (1 - t), 0]); for (let k = 0; k < 8; k++) M.tube(at(k / 8), at((k + 1) / 8), .055, .055, DARK, 0, 4); for (const t of [.17, .5, .83]) { const p = at(t), s = V.add(p, [0, -2.6, 0]); M.tube(p, s, .04, .04, STEEL, 0, 4); M.box(V.add(s, [0, -.1, 0]), e, UP, d, [1.1, .06, .3], RED); M.box(V.add(s, V.add([0, .35, 0], V.mul(d, -.3))), e, UP, d, [1.1, .4, .05], RED); } }
    for (const p of [P[0], P.at(-1)]) { solid.box('wood', V.add(p, V.mul(e, 8)), d, e, 4.5, 3, p[1] - 2, p[1] + 5.5); M.box(V.add(p, V.add([0, 2, 0], V.mul(e, 8))), d, UP, e, [4.5, 3, 3], WOOD); M.box(V.add(p, V.add([0, 5.3, 0], V.mul(e, 8))), d, UP, e, [5.2, .4, 3.7], WHITE); M.box(V.add(p, V.add([0, 2.4, 0], V.mul(e, 4.95))), d, UP, e, [3, .8, .04], LIGHT, 2); } }
  // Snow-capped boulders along the edges
  for (let i = 0; i < 260; i++) { const s = 3700 + R() * 6200, a = course.at(s), v = (R() < .5 ? -1 : 1) * (a.half + 3 + R() * R() * 34), r = .5 + R() * R() * 2.6; if (v > 0 && s > VILLAGE.s0 - 40 && s < VILLAGE.s1 + 40) continue; const p = on(s, v, r * .38); solid.rock(p, r); M.rock(p, r, R); }
  // Old ski and board tracks
  const T = []; for (let k = 0; k < 16; k++) { const A = 3 + R() * 9, L = 18 + R() * 34, ph = R() * 9, off = (R() - .5) * 14, s0 = 3650 + R() * 900, w = .07 + R() * .07; let pr = null; for (let s = s0; s < 7800; s += 3) { const a = course.at(s), lim = a.half - 3, v = clamp(off + A * Math.sin(s / L + ph) + 3 * Math.sin(s / 91 + ph), -lim, lim), e = [on(s, v - w, .045), on(s, v + w, .045)]; if (pr && !KICKERS.some(q => Math.abs(q.s - s) < 5)) { const f = (p, k) => T.push(...p, 0, 1, 0, k, 0, 0, .24); f(pr[0], -1); f(pr[1], 1); f(e[0], -1); f(pr[1], 1); f(e[1], 1); f(e[0], -1); } pr = e; } }
  return { props: new Float32Array(M.v), tracks: new Float32Array(T) };
}
