import { V, clamp } from '../engine/math.js';

const CELL = 16, BODY = .3, TALL = 1.5;
/**
 * What each material does. limit: speed straight into it (m/s) he can take standing. bounce: share of that speed returned.
 * rub: how much sliding along it costs.
 */
export const MATERIALS = {
  tree: { limit: 4.5, bounce: .2, rub: .25 }, wood: { limit: 4, bounce: .25, rub: .2 }, steel: { limit: 3.5, bounce: .35, rub: .1 },
  stone: { limit: 4, bounce: .3, rub: .35 }, net: { limit: 17, bounce: .3, rub: .3 }, flex: { limit: Infinity, bounce: 0, rub: 0 },
};

/** Everything solid on the mountain except the trees, which live on the GPU. */
export class Solids {
  constructor() { this.cells = new Map(); this.all = []; this.moving = new Set(); }
  #add(o, x0, z0, x1, z1) {
    this.all.push(o); const c = v => Math.floor(v / CELL);
    for (let x = c(x0 - 1); x <= c(x1 + 1); x++) for (let z = c(z0 - 1); z <= c(z1 + 1); z++) { const k = x + ',' + z; if (!this.cells.has(k)) this.cells.set(k, []); this.cells.get(k).push(o); }
    return o;
  }
  /** Upright post from base p. */
  pole(kind, p, r, h) { return this.#add({ shape: 'pole', kind, at: p, r, y0: p[1] - 1, y1: p[1] + h }, p[0] - r, p[2] - r, p[0] + r, p[2] + r); }
  /** Boulder: an ellipsoid, so he can ride or jump over the top of a low one. */
  rock(p, r) { return this.#add({ shape: 'rock', kind: 'stone', at: p, r, ry: r * .72 }, p[0] - r, p[2] - r, p[0] + r, p[2] + r); }
  /** Box on the ground. X, Z: horizontal unit axes. hx, hz: half sizes. */
  box(kind, p, X, Z, hx, hz, y0, y1) { const r = Math.hypot(hx, hz); return this.#add({ shape: 'box', kind, at: p, X, Z, hx, hz, y0, y1 }, p[0] - r, p[2] - r, p[0] + r, p[2] + r); }
  /** Fence or rail between a and b, `h` tall. */
  wall(kind, a, b, r, h) { return this.#add({ shape: 'wall', kind, at: V.lerp(a, b, .5), a, b, r, y0: Math.min(a[1], b[1]) - 1, h }, Math.min(a[0], b[0]) - r, Math.min(a[2], b[2]) - r, Math.max(a[0], b[0]) + r, Math.max(a[2], b[2]) + r); }
  near(x, z) { return this.cells.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL)) ?? []; }

  /** Bends a gate or flag the way he was going. It swings back up by itself. */
  strike(o, vel) { const v = Math.hypot(vel[0], vel[2]) || 1; o.dir = [vel[0] / v, 0, vel[2] / v]; o.swing = Math.max(o.swing ?? 0, Math.min(14, 3 + v * .6)); o.bend ??= 0; this.moving.add(o); }
  /** write(offset, floats) updates the drawn copy of whatever is swinging. */
  update(dt, write) {
    for (const o of this.moving) {
      for (let k = 0; k < 4; k++) { o.swing += (-90 * o.bend - 5 * o.swing) * dt / 4; o.bend += o.swing * dt / 4; if (Math.abs(o.bend) > 1.35) { o.bend = Math.sign(o.bend) * 1.35; o.swing *= -.2; } }
      if (Math.abs(o.bend) < .004 && Math.abs(o.swing) < .05) { o.bend = o.swing = 0; this.moving.delete(o); }
      const s = o.mesh, d = s.slice(), [dx, , dz] = o.dir, c = Math.cos(o.bend), n = Math.sin(o.bend);
      for (let i = 0; i < d.length; i += 10) { const [bx, by, bz] = foot(o, s[i], s[i + 2]); for (const [j, ox, oy, oz] of [[0, bx, by, bz], [3, 0, 0, 0]]) { const x = s[i + j] - ox, y = s[i + j + 1] - oy, z = s[i + j + 2] - oz, along = x * dx + z * dz, a = along * c + y * n; d[i + j] = ox + x + dx * (a - along); d[i + j + 1] = oy + y * c - along * n; d[i + j + 2] = oz + z + dz * (a - along); } }
      write(o.offset, d);
    }
  }
}

/** The point on the snow a part of a gate hinges at: straight below it, so both poles stay planted. */
function foot(o, x, z) { if (!o.a) return o.at; const u = o.b[0] - o.a[0], w = o.b[2] - o.a[2]; return V.lerp(o.a, o.b, clamp(((x - o.a[0]) * u + (z - o.a[2]) * w) / (u * u + w * w), 0, 1)); }

/** How far a standing body at p overlaps o, and which way out is. Null if they do not touch. */
export function touch(o, p, vel) {
  const away = (x, z) => { const l = Math.hypot(x, z); if (l > 1e-4) return [x / l, 0, z / l]; const v = Math.hypot(vel[0], vel[2]) || 1; return [-vel[0] / v, 0, -vel[2] / v]; };
  if (o.shape === 'rock') {
    const R = o.r + BODY, H = o.ry + .06, y = clamp(o.at[1], p[1], p[1] + TALL), d = [(p[0] - o.at[0]) / R, (y - o.at[1]) / H, (p[2] - o.at[2]) / R], l = V.len(d); if (l >= 1) return null;
    if (l < 1e-3) return { n: away(0, 0), depth: R }; const n = V.norm([d[0] / R, d[1] / H, d[2] / R]); return { n, depth: (1 - l) / l * V.len([d[0] * R, d[1] * H, d[2] * R]) };
  }
  if (o.shape === 'wall') {
    const x = o.b[0] - o.a[0], z = o.b[2] - o.a[2], t = clamp(((p[0] - o.a[0]) * x + (p[2] - o.a[2]) * z) / (x * x + z * z), 0, 1), top = o.a[1] + (o.b[1] - o.a[1]) * t + o.h; if (p[1] > top || p[1] + TALL < o.y0) return null;
    const dx = p[0] - o.a[0] - x * t, dz = p[2] - o.a[2] - z * t, l = Math.hypot(dx, dz), R = o.r + BODY; return l < R ? { n: away(dx, dz), depth: R - l } : null;
  }
  if (p[1] > o.y1 || p[1] + TALL < o.y0) return null;
  const dx = p[0] - o.at[0], dz = p[2] - o.at[2];
  if (o.shape === 'pole') { const l = Math.hypot(dx, dz), R = o.r + BODY; return l < R ? { n: away(dx, dz), depth: R - l } : null; }
  const u = dx * o.X[0] + dz * o.X[2], w = dx * o.Z[0] + dz * o.Z[2], a = o.hx + BODY - Math.abs(u), b = o.hz + BODY - Math.abs(w); if (a <= 0 || b <= 0) return null;
  const top = o.y1 - p[1]; if (top < .5 && top < a && top < b) return { n: [0, 1, 0], depth: top };
  return a < b ? { n: V.mul(o.X, Math.sign(u) || 1), depth: a } : { n: V.mul(o.Z, Math.sign(w) || 1), depth: b };
}
