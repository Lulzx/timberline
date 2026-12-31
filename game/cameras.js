import { V, clamp, lerp, smooth } from '../engine/math.js';
const DEG = Math.PI / 180;
/** 30 s flight: [t, metres behind rider, height above ground, sideways, look-ahead, look height, fov, roll]. */
const KEYS = [[0, 90, 290, 60, 1150, 0, 60, 0], [4, 80, 215, 20, 800, 0, 60, 2], [7, 56, 72, -10, 330, 6, 61, 5], [9.5, 30, 15, -5, 80, 3, 63, 3], [13, 24, 11, 5, 60, 2, 64, -3], [16, 24, 12, -8, 55, 1, 64, 3], [18.5, 32, 27, -36, 60, 0, 62, 7], [21.5, 36, 33, -66, 120, 2, 60, 9], [24.5, 50, 48, -92, 230, 4, 58, 5], [27.5, 85, 135, -140, 480, 10, 58, 2], [30, 120, 220, -190, 760, 20, 58, 0]];
export const CINE = { length: 30, s0: 3650, speed: 33 };
export function cinematic(t, course, world) {
  let i = 0; while (i < KEYS.length - 2 && KEYS[i + 1][0] <= t) i++; const k = j => KEYS[clamp(j, 0, KEYS.length - 1)], [a, b, c, d] = [k(i - 1), k(i), k(i + 1), k(i + 2)], u = clamp((t - b[0]) / (c[0] - b[0]), 0, 1);
  const q = n => { const m0 = (c[n] - a[n]) / Math.max(.001, c[0] - a[0]) * (c[0] - b[0]), m1 = (d[n] - b[n]) / Math.max(.001, d[0] - b[0]) * (c[0] - b[0]), u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * b[n] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * c[n] + (u3 - u2) * m1; };
  const s = CINE.s0 + CINE.speed * t, A = soft(course, s - q(1)), up = q(2), p = V.add(A.p, V.mul(A.side, q(3))), L = soft(course, s + q(4) * .55), ground = [-4, -3, -2, -1, 0, 1, 2, 3, 4].reduce((s, k) => s + world.height(p[0] + A.d[0] * k * 7, p[2] + A.d[2] * k * 7), 0) / 9; // averaged, so jumps do not kick the camera
  let eye = [p[0], Math.max(A.p[1] + up, ground + Math.min(up, lerp(10, 25, smooth(12, 34, Math.abs(q(3)))))), p[2]], tgt = V.add(L.p, [0, q(5), 0]), w = smooth(4.5, 9, t);
  if (w >= 1) return pose(eye, tgt, q(6), q(7)); const o = opening(t, world); return pose(V.lerp(o.eye, eye, w), V.lerp(o.tgt, tgt, w), lerp(o.fov, q(6), w), q(7) * w);
}
/** Establishing shot over the spur, in world space: [t, x, z, height above valley floor, look x, look z, look height, fov]. */
const OPEN = [[0, -158, 1168, 434, 70, -60, 20, 62], [3.2, -104, 1070, 436, 90, -40, 35, 62], [6, 170, 930, 400, 110, 130, 80, 62], [8.5, 560, 860, 230, 300, 380, 40, 62]];
function opening(t, world) { let i = 0; while (i < OPEN.length - 2 && OPEN[i + 1][0] <= t) i++; const k = j => OPEN[clamp(j, 0, OPEN.length - 1)], [a, b, c, d] = [k(i - 1), k(i), k(i + 1), k(i + 2)], u = clamp((t - b[0]) / (c[0] - b[0]), 0, 1), h = c[0] - b[0];
  const q = n => { const m0 = i ? (c[n] - a[n]) / (c[0] - a[0]) * h : c[n] - b[n], m1 = d === c ? c[n] - b[n] : (d[n] - b[n]) / (d[0] - b[0]) * h, u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * b[n] + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * c[n] + (u3 - u2) * m1; };
  const floor = world.height(-300, 260), x = q(1), z = q(2); return { eye: [x, Math.max(floor + q(3), world.height(x, z) + 24), z], tgt: [q(4), floor + q(6), q(5)], fov: q(7) }; }
/** Averages the course over a window so the camera ignores small wiggles. */
function soft(c, s) { let p = [0, 0, 0], d = [0, 0, 0]; for (let k = -4; k <= 4; k++) { const a = c.at(s + k * 11); p = V.add(p, a.p); d = V.add(d, a.d); } d = V.norm(d); return { p: V.mul(p, 1 / 9), d, side: [-d[2], 0, d[0]] }; }
export function pose(eye, tgt, fov, roll = 0) { const fwd = V.norm(V.sub(tgt, eye)), r = V.norm(V.cross(fwd, [0, 1, 0])), u = V.cross(r, fwd), a = roll * DEG; return { eye, fwd, up: V.add(V.mul(u, Math.cos(a)), V.mul(r, Math.sin(a))), fov: fov * DEG }; }
export class Chase {
  update(dt, r, world) { const h = V.norm([r.vel[0], 0, r.vel[2]]), sp = V.len(r.vel); this.h = this.h ? V.norm(V.lerp(this.h, h, 1 - Math.exp(-dt * 3.2))) : h; const want = [r.pos[0] - this.h[0] * 6.2, r.pos[1] + 2.7, r.pos[2] - this.h[2] * 6.2]; want[1] = Math.max(want[1], world.height(want[0], want[2]) + 1.4);
    this.y = this.y === undefined || Math.abs(this.y - want[1]) > 20 ? want[1] : lerp(this.y, want[1], 1 - Math.exp(-dt * 9)); this.roll = lerp(this.roll ?? 0, r.lean * 7, 1 - Math.exp(-dt * 4)); return pose([want[0], this.y, want[2]], V.add(r.pos, [this.h[0] * 9, .3, this.h[2] * 9]), 64 + clamp(sp - 15, 0, 25) * .7, this.roll); }
}
export class Fly {
  constructor() { this.eye = [900, 700, 1500]; this.yaw = -2; this.pitch = -.2; }
  from(c) { this.eye = [...c.eye]; this.yaw = Math.atan2(c.fwd[2], c.fwd[0]); this.pitch = Math.asin(clamp(c.fwd[1], -1, 1)); }
  update(dt, inp, world) { this.yaw += inp.mx * .0024; this.pitch = clamp(this.pitch - inp.my * .0024, -1.5, 1.5); const c = Math.cos(this.pitch), f = [Math.cos(this.yaw) * c, Math.sin(this.pitch), Math.sin(this.yaw) * c], r = V.norm(V.cross(f, [0, 1, 0])), v = inp.fast ? 260 : 45; this.eye = V.add(this.eye, V.add(V.mul(f, inp.y * v * dt), V.mul(r, inp.x * v * dt))); this.eye[1] = Math.max(this.eye[1] + inp.lift * v * dt, world.height(this.eye[0], this.eye[2]) + 1.6); return pose(this.eye, V.add(this.eye, f), 60); }
}
