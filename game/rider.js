import { V, clamp, lerp, rng } from '../engine/math.js';
import { KICKERS, riderLine } from './features.js';
import { TILE, TILES, SLOTS, WORLD } from '../engine/config.js';
const RED = [1.5, .02, .11, 1], BLACK = [.018, .018, .024, 1], SKIN = [.42, .24, .17, 1], BOARD = [.05, .16, .22, 1], GOG = [.9, .45, .1, 1];

/** Snowboarder: arcade physics, procedural pose, trail and spray. */
export class Rider {
  constructor(world, course) { this.w = world; this.c = course; this.R = rng(4); this.trail = []; this.puffs = []; this.reset(200); }
  reset(s) { const a = this.c.at(s); this.pos = [a.p[0], this.w.height(a.p[0], a.p[2]), a.p[2]]; this.vel = V.mul(a.d, 12); this.yaw = Math.atan2(a.d[2], a.d[0]); this.lean = 0; this.air = 0; this.crouch = .4; this.crash = 0; this.hint = -1; this.trail.length = 0; this.n = [0, 1, 0]; }
  /** Player-driven step. */
  step(dt, input) {
    const w = this.w; if (this.crash > 0) { this.crash -= dt; if (this.crash <= 0) { const s = this.c.nearest(this.pos[0], this.pos[2], -1).i * this.c.step; this.reset(s + 4); } this.vel = V.mul(this.vel, Math.exp(-dt * 4)); this.pos = V.add(this.pos, V.mul(this.vel, dt)); this.pos[1] = w.height(this.pos[0], this.pos[2]); return; }
    const h = w.height(this.pos[0], this.pos[2]), n = w.normal(this.pos[0], this.pos[2]), ground = this.pos[1] <= h + .05, sp = Math.hypot(this.vel[0], this.vel[2]);
    this.yaw += input.x * dt * (ground ? 1.9 / (1 + sp * .018) : 2.6); this.lean += (input.x * clamp(sp / 22, .2, 1) * .75 - this.lean) * Math.min(1, dt * 7); this.crouch += ((input.jump ? 1 : input.tuck || input.boost ? .85 : .35) - this.crouch) * Math.min(1, dt * 9);
    this.vel[1] -= 9.81 * dt * (ground ? 1 : 1.35);
    if (ground) {
      const vn = V.dot(this.vel, n); if (vn < 0) this.vel = V.sub(this.vel, V.mul(n, vn));
      const f = V.norm([Math.cos(this.yaw), 0, Math.sin(this.yaw)]), side = [-f[2], 0, f[0]], vs = V.dot(this.vel, side); this.vel = V.sub(this.vel, V.mul(side, vs * Math.min(1, dt * 5.5))); this.slip = Math.abs(vs);
      const near = this.c.nearest(this.pos[0], this.pos[2], this.hint); this.hint = near.d < 150 ? near.i : -1; const off = near.d > this.c.half[near.i] + 4;
      const v = V.len(this.vel), drag = (input.brake ? 1.1 : 0) + (off ? .16 : .012) + v * v * (input.tuck ? .000012 : .00002) * 10; this.vel = V.mul(this.vel, Math.exp(-drag * dt)); if (v < 9 && !input.brake) this.vel = V.add(this.vel, V.mul(f, dt * 7));
      if (input.boost && !input.brake) this.vel = V.add(this.vel, V.mul(f, dt * 12)); // air drag sets the top speed
      if (this.wasJump && !input.jump) { this.vel[1] += 6.2; this.pos[1] += .08; } this.wasJump = input.jump; this.air = 0;
    } else { this.air += dt; this.slip = 0; }
    this.pos = V.add(this.pos, V.mul(this.vel, dt)); const h2 = w.height(this.pos[0], this.pos[2]); if (this.pos[1] < h2) { if (this.air > .35) this.burst(14); this.pos[1] = h2; }
    this.grind = false; for (const q of this.w.rails ?? []) { const ab = V.sub(q.b, q.a), L = V.dot(ab, ab), t = V.dot(V.sub(this.pos, q.a), ab) / L; if (t < 0 || t > 1) continue; const p = V.lerp(q.a, q.b, t), dy = this.pos[1] - p[1]; if (Math.hypot(this.pos[0] - p[0], this.pos[2] - p[2]) < .75 && dy < .35 && dy > -.7 && this.vel[1] < 1.5 && this.pos[1] > h2 + .3) { const d = V.norm(ab), v = V.dot(this.vel, d); if (Math.abs(v) < 4) break; this.pos = p; this.vel = V.mul(d, v); this.grind = true; this.air = 0; if (input.jump) this.wasJump = true; else if (this.wasJump) { this.wasJump = false; this.vel[1] += 5; this.pos[1] += .4; } } }
    this.n = V.norm(V.lerp(this.n, n, Math.min(1, dt * 10))); this.collide(); this.effects(dt, sp, this.air < .05 && !this.grind);
  }
  /** Scripted step used by the cinematic. */
  follow(s, dt) {
    const a = this.c.at(s), k = riderLine(s), kd = 7 / 34 * Math.cos(s / 34) + 4 / 77 * Math.cos(s / 77 + 1), p = V.add(a.p, V.mul(a.side, k)); this.pos = [p[0], this.w.height(p[0], p[2]), p[2]];
    const d = V.norm(V.add(a.d, V.mul(a.side, kd))); this.yaw = Math.atan2(d[2], d[0]); this.vel = V.mul(d, 32); this.lean = -Math.sin(s / 34) * .6; this.crouch = .5; this.slip = 3; this.n = this.w.normal(p[0], p[2]); this.air = 0;
    // Ballistic arc off any kicker on his line
    for (const q of KICKERS) { const u = s - q.s + 1.5; if (u > 0 && u < 60 && Math.abs(riderLine(q.s) - q.v) < q.w) { const b = this.c.at(q.s - 1.5), l = V.add(b.p, V.mul(b.side, q.v)), y = this.w.height(l[0], l[2]) + u * .16 - 4.9 * (u / 33) ** 2; if (y > this.pos[1] + .05) { this.air = u / 33; this.pos[1] = y; this.crouch = .95; this.lean *= .4; this.n = [0, 1, 0]; } } }
    if (dt) this.effects(dt, 32, !this.air);
  }
  /** Tree data lives on the GPU; fetch just the 3x3 tiles around the rider. */
  collide() {
    const tx = Math.floor((this.pos[0] + WORLD / 2) / TILE), tz = Math.floor((this.pos[2] + WORLD / 2) / TILE), key = tz * TILES + tx;
    if (key !== this.key && !this.busy && tx > 0 && tz > 0 && tx < TILES - 1 && tz < TILES - 1) { this.busy = true; const g = this.w.gpu, S = SLOTS * 8, b = g.buffer(S * 9 + 144, 9), e = g.device.createCommandEncoder(), ids = []; for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) { const t = key + z * TILES + x; e.copyBufferToBuffer(this.w.trees, t * S, b, ids.length * S, S); e.copyBufferToBuffer(this.w.tiles, t * 16, b, S * 9 + ids.length * 16, 16); ids.push(t); } g.queue.submit([e.finish()]);
      b.mapAsync(1).then(() => { const u = new Uint32Array(b.getMappedRange()), o = []; ids.forEach((t, i) => { const n = u[(S * 9 + i * 16) / 4 + 2]; for (let k = 0; k < n; k++) { const q = i * SLOTS * 2 + k * 2, a = u[q], c = u[q + 1]; o.push([(t % TILES) * TILE - WORLD / 2 + (a & 4095) / 4095 * TILE, Math.floor(t / TILES) * TILE - WORLD / 2 + (a >> 12 & 4095) / 4095 * TILE, (c >> 16 & 255) / 255 * 1.3 + .2, (c & 65535) / 65535 * 3200 - 200]); } }); this.near = o; b.destroy(); this.key = key; this.busy = false; }).catch(() => { this.busy = false; }); }
    for (const t of this.near ?? []) { const dx = this.pos[0] - t[0], dz = this.pos[2] - t[1]; if (dx * dx + dz * dz < (.35 + .45 * t[2]) ** 2 && this.pos[1] < t[3] + t[2] * 13) { this.crash = 1.1; this.burst(60); return; } }
  }
  burst(n) { for (let i = 0; i < n; i++) this.puffs.push({ p: [...this.pos], v: V.add(V.mul(this.vel, .35), [(this.R() - .5) * 6, this.R() * 4, (this.R() - .5) * 6]), r: .1 + this.R() * .22, t: 0, l: .5 + this.R() * .7 }); }
  effects(dt, sp, ground) {
    const f = [Math.cos(this.yaw), 0, Math.sin(this.yaw)]; this.acc = (this.acc ?? 0) + dt * sp * (.8 + Math.abs(this.lean) * 5) * (ground ? 1 : 0);
    while (this.acc > 1) { this.acc--; const s = Math.sign(this.lean) || 1; this.puffs.push({ p: V.add(V.sub(this.pos, V.mul(f, .5 + this.R() * .4)), [0, .08, 0]), v: [this.vel[0] * .35 + f[2] * s * (1 + this.R() * 4), .8 + this.R() * 2.4, this.vel[2] * .35 - f[0] * s * (1 + this.R() * 4)], r: .06 + this.R() * .16, t: 0, l: .35 + this.R() * .6 }); }
    for (const q of this.puffs) { q.t += dt; q.v = [q.v[0] * (1 - 2 * dt), q.v[1] - 5 * dt, q.v[2] * (1 - 2 * dt)]; q.p = V.add(q.p, V.mul(q.v, dt)); } this.puffs = this.puffs.filter(q => q.t < q.l).slice(-1200);
    const last = this.trail.at(-1); if (!last || Math.hypot(last.p[0] - this.pos[0], last.p[2] - this.pos[2]) > .7) { this.trail.push({ p: [...this.pos], s: [-f[2], 0, f[0]], g: ground, w: .16 + Math.min(.3, (this.slip ?? 0) * .05) }); if (this.trail.length > 900) this.trail.shift(); }
  }
  /** Builds this frame's vertex data for the renderer. */
  mesh() {
    const o = [], n = this.crash > 0 ? [.6, .5, .6] : this.n, f0 = [Math.cos(this.yaw), 0, Math.sin(this.yaw)], f = V.norm(V.sub(f0, V.mul(n, V.dot(f0, n)))), s0 = V.cross(f, n), tilt = this.lean * .75, u = V.norm(V.add(V.mul(n, Math.cos(tilt)), V.mul(s0, Math.sin(tilt)))), s = V.cross(f, u), c = this.crouch, at = (x, y, z) => V.add(this.pos, V.add(V.mul(f, x), V.add(V.mul(u, y), V.mul(s, z))));
    const cap = (a, b, ra, rb, col) => { const ax = V.norm(V.sub(b, a)), p = V.norm(V.cross(Math.abs(ax[1]) < .9 ? [0, 1, 0] : [1, 0, 0], ax)), q = V.cross(ax, p), rings = [[a, 0, -1, ra], [a, .75, -.66, ra], [a, 1, 0, ra], [b, 1, 0, rb], [b, .75, .66, rb], [b, 0, 1, rb]], vs = (r, i) => { const t = i / 8 * Math.PI * 2, d = V.add(V.mul(p, Math.cos(t) * r[1]), V.add(V.mul(q, Math.sin(t) * r[1]), V.mul(ax, r[2]))); return [...V.add(r[0], V.mul(d, r[3])), ...d, ...col]; }; for (let k = 0; k < 5; k++) for (let i = 0; i < 8; i++) { const A = vs(rings[k], i), B = vs(rings[k], i + 1), C = vs(rings[k + 1], i), D = vs(rings[k + 1], i + 1); o.push(...A, ...B, ...C, ...B, ...D, ...C); } };
    const hip = at(-.05, .86 - c * .28, -.14 * c), chest = at(.04, 1.36 - c * .42, .12 * c), head = at(.12, 1.68 - c * .46, .16 * c), kF = at(.3, .5 - c * .1, .16 * c), kB = at(-.3, .5 - c * .1, .16 * c), aF = at(.27, .12, 0), aB = at(-.27, .12, 0);
    for (const z of [-.09, 0, .09]) cap(at(-.74, .05, z), at(.74, .05, z), .045, .045, BOARD); cap(aF, kF, .085, .1, BLACK); cap(kF, hip, .1, .13, BLACK); cap(aB, kB, .085, .1, BLACK); cap(kB, hip, .1, .13, BLACK);
    cap(hip, chest, .17, .2, RED); const hF = at(.62, 1.1 - c * .3, .22 - tilt * .3), hB = at(-.58, 1.12 - c * .3, .18 + tilt * .3), eF = at(.36, 1.12 - c * .36, .1), eB = at(-.32, 1.14 - c * .36, .08); cap(chest, eF, .1, .075, RED); cap(eF, hF, .075, .055, RED); cap(chest, eB, .1, .075, RED); cap(eB, hB, .075, .055, RED); cap(hF, hF, .07, .07, BLACK); cap(hB, V.add(hB, [0, .01, 0]), .07, .07, BLACK);
    cap(head, V.add(head, V.mul(u, .06)), .125, .135, RED); cap(V.add(head, V.mul(f, .07)), V.add(head, V.add(V.mul(f, .075), V.mul(u, .05))), .085, .085, GOG); cap(V.add(head, V.mul(u, -.12)), head, .06, .07, SKIN);
    const T = [], q = this.trail; for (let i = 1; i < q.length; i++) { const a = q[i - 1], b = q[i]; if (!a.g || !b.g || Math.hypot(a.p[0] - b.p[0], a.p[2] - b.p[2]) > 4) continue; const al = i => Math.min(1, i / 120) * .5, v = (e, k, i) => { const x = e.p[0] + e.s[0] * k * e.w, z = e.p[2] + e.s[2] * k * e.w; return [x, this.w.height(x, z) + .05, z, 0, 1, 0, k, 0, 0, al(i)]; }; const A = v(a, -1, i - 1), B = v(a, 1, i - 1), C = v(b, -1, i), D = v(b, 1, i); T.push(...A, ...B, ...C, ...B, ...D, ...C); }
    const pf = []; for (const q of this.puffs) { const k = q.t / q.l; pf.push(...q.p, q.r * (1 + k * 3), .42 * (1 - k)); }
    return { actor: new Float32Array(o), trail: new Float32Array(T), puff: new Float32Array(pf), rider: [this.pos[0], this.pos[1] + .7, this.pos[2], 1] };
  }
}
