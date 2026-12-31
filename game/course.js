import { clamp, lerp, V } from '../engine/math.js';
export const CONTROL = [[2350, 4100], [2000, 3400], [1720, 2750], [1330, 2230], [960, 1700], [900, 1120], [560, 560], [-20, 270], [-520, 250], [-860, -30], [-820, -430], [-430, -640], [80, -590], [540, -850], [700, -1400], [620, -1950], [280, -2500], [-250, -3050], [-200, -3900]];
export class Course {
  constructor(piste) { Object.assign(this, piste); }
  /** Position, tangent and half-width at distance s along the run. */
  at(s) { const f = clamp(s / this.step, 0, this.points.length - 1.001), i = f | 0, t = f - i, a = this.tan[i], b = this.tan[i + 1]; const d = V.norm([lerp(a[0], b[0], t), 0, lerp(a[1], b[1], t)]); return { p: V.lerp(this.points[i], this.points[i + 1], t), d, side: [-d[2], 0, d[0]], half: lerp(this.half[i], this.half[i + 1], t) }; }
  nearest(x, z, hint) { let best = hint, bd = 1e18; const n = this.points.length, lo = hint < 0 ? 0 : Math.max(0, hint - 40), hi = hint < 0 ? n : Math.min(n, hint + 40); for (let i = lo; i < hi; i++) { const p = this.points[i], d = (p[0] - x) ** 2 + (p[2] - z) ** 2; if (d < bd) { bd = d; best = i; } } return { i: best, d: Math.sqrt(bd) }; }
}
