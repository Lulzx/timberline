import { V, clamp, lerp, smooth, rng } from '../engine/math.js';
import { MATERIALS, touch } from './solids.js';
import { KICKERS, riderLine } from './features.js';
import { TILE, TILES, SLOTS, WORLD } from '../engine/config.js';
const RED = [1.5, .02, .11, 1], BLACK = [.018, .018, .024, 1], SKIN = [.42, .24, .17, 1], BOARD = [.05, .16, .22, 1], GOG = [.9, .45, .1, 1];

const G = 9.81, PUFFS = 3600, STAMPS = 5000;
/** How the two kinds of snow behave: groomed run and untouched powder. Lengths in metres. */
const GROOMED = { grip: .92, skid: .46, friction: .028, plough: 0, depth: .022, spray: .55 };
const POWDER = { grip: .74, skid: .40, friction: .040, plough: .085, depth: .19, spray: 1.25 };
const ease = (x, to, rate, dt) => x + (to - x) * (1 - Math.exp(-rate * dt));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// The rings of a capsule: how wide each is, how far along the axis, and eight points round it
const RING_W = [0, .75, 1, 1, .75, 0], RING_UP = [-1, -.66, 0, 0, .66, 1], COS8 = Array.from({ length: 9 }, (_, i) => Math.cos(i / 4 * Math.PI)), SIN8 = Array.from({ length: 9 }, (_, i) => Math.sin(i / 4 * Math.PI));
/**
 * Snowboarder. The board turns because it is on edge: its sidecut sets the radius, the snow sets how much
 * force the edge can hold, and past that it skids. Also builds his pose, the track he presses and the spray.
 */
export class Rider {
  constructor(world, course) { this.w = world; this.c = course; this.R = rng(4); this.trail = []; this.stamps = []; this.stampBase = 0; this.pf = new Float32Array(PUFFS * 9); this.pn = 0; this.reset(200); }
  reset(s) {
    const a = this.c.at(s); this.pos = [a.p[0], this.w.height(a.p[0], a.p[2]), a.p[2]]; this.vel = V.mul(a.d, 9); this.yaw = Math.atan2(a.d[2], a.d[0]); this.n = [0, 1, 0]; this.hint = -1; this.trail.length = 0; this.lastStamp = null;
    // edge: -1 left to 1 right. engage: how long it has been held. load / rebound: legs folding through a turn, then releasing.
    Object.assign(this, { lean: 0, air: 0, crouch: .4, crash: 0, edge: 0, edgeV: 0, engage: 0, bite: 0, yawRate: 0, roll: 0, rollV: 0, force: 0, weight: G, load: 0, rebound: 0, spring: 0, turn: null, kick: null, brake: 0, brakeSide: 0, push: 0, wind: 1, tuck: 0, sink: 0, powder: 0, slip: 0, angle: 0, ahead: 1, charge: 0, off: false, braking: false, grind: false, wasJump: false, impact: null, fall: 0 });
  }
  /** Falling: he slides and rolls to a stop, still bouncing off whatever is in the way. */
  tumble(dt) {
    this.crash -= dt; if (this.crash <= 0) { const s = this.c.nearest(this.pos[0], this.pos[2], -1).i * this.c.step; this.reset(s + 4); return; }
    const w = this.w, h = w.height(this.pos[0], this.pos[2]), low = this.pos[1] <= h + .05, from = [...this.pos]; this.vel[1] -= G * dt; if (low) { const n = w.normal(this.pos[0], this.pos[2]), vn = V.dot(this.vel, n); if (vn < 0) this.vel = V.sub(this.vel, V.mul(n, vn * 1.2)); this.vel = V.mul(this.vel, Math.exp(-dt * 2.6)); }
    const v = V.len(this.vel); this.fall += dt * v * .75 * Math.min(1, this.crash); if (low && v > 2 && this.R() < dt * v * 5) this.burst(2); // the body ploughs up snow as it goes
    this.pos = V.add(this.pos, V.mul(this.vel, dt)); this.pos[1] = Math.max(this.pos[1], w.height(this.pos[0], this.pos[2])); this.collide(from); this.fly(dt);
  }
  /** Player-driven step. */
  step(dt, input) {
    const w = this.w; if (this.crash > 0) { this.tumble(dt); return; }
    const h = w.height(this.pos[0], this.pos[2]), n = w.normal(this.pos[0], this.pos[2]), ground = this.pos[1] <= h + .05; let jumped = false;
    this.vel[1] -= G * dt * (ground ? 1 : 1.35);
    if (ground) {
      const vn = V.dot(this.vel, n); if (vn < 0) this.vel = V.sub(this.vel, V.mul(n, vn));
      if (this.air > .2) this.sink += clamp(-vn, 0, 12) * lerp(.004, .025, this.powder); // a landing presses in, then the board floats back up
      this.weight = ease(this.weight, clamp(-vn / dt, 0, 30), 24, dt); this.air = 0; this.popped = false; this.glide(dt, input, n);
      if (input.jump) this.charge = Math.min(1, this.charge + dt / .6);
      else if (this.wasJump) { this.vel[1] += lerp(4.2, 6.9, this.charge); this.pos[1] += .08; this.charge = 0; jumped = this.popped = true; }
      this.wasJump = input.jump;
    } else this.drift(dt, input);
    const from = [...this.pos]; this.pos = V.add(this.pos, V.mul(this.vel, dt)); const h2 = w.height(this.pos[0], this.pos[2]);
    if (this.pos[1] < h2) { if (this.air > .3) this.burst(18 + 50 * clamp(-this.vel[1] / 12, 0, 1)); this.pos[1] = h2; }
    else if (ground && !jumped && !this.grind && !this.launches()) { // legs reach down over small dips, so only a real drop leaves the snow
      this.pos[1] = h2; const m = w.normal(this.pos[0], this.pos[2]), out = V.dot(this.vel, m); if (out > 0) this.vel = V.sub(this.vel, V.mul(m, out));
    }
    this.grind = false; for (const q of this.w.rails ?? []) { const ab = V.sub(q.b, q.a), L = V.dot(ab, ab), t = V.dot(V.sub(this.pos, q.a), ab) / L; if (t < 0 || t > 1) continue; const p = V.lerp(q.a, q.b, t), dy = this.pos[1] - p[1]; if (Math.hypot(this.pos[0] - p[0], this.pos[2] - p[2]) < .75 && dy < .35 && dy > -.7 && this.vel[1] < 1.5 && this.pos[1] > h2 + .3) { const d = V.norm(ab), v = V.dot(this.vel, d); if (Math.abs(v) < 4) break; this.pos = p; this.vel = V.mul(d, v); this.grind = true; this.air = 0; if (input.jump) this.wasJump = true; else if (this.wasJump) { this.wasJump = false; this.vel[1] += 5; this.pos[1] += .4; } } }
    const stance = input.jump ? .55 + .45 * this.charge : .3 + .42 * this.load + .5 * Math.max(this.tuck, input.boost ? .9 : 0) + .3 * this.brake - .28 * this.rebound + clamp(this.weight / G - 1, 0, 1) * .25;
    this.crouch = ease(this.crouch, this.air > .05 ? .62 : clamp(stance, .05, 1), 11, dt);
    this.n = V.norm(V.lerp(this.n, n, Math.min(1, dt * 10))); this.collide(from); this.effects(dt, this.air < .05 && !this.grind);
  }
  /** Will the snow drop away faster than the legs can follow? */
  launches() { const gap = t => this.pos[1] + this.vel[1] * t - G * t * t / 2 - this.w.height(this.pos[0] + this.vel[0] * t, this.pos[2] + this.vel[2] * t); return gap(.1) > .21 && gap(.17) > .24; }
  /** The board on snow. Angles and turn rates are positive to the right. */
  glide(dt, input, n) {
    const v = V.len(this.vel), near = this.c.nearest(this.pos[0], this.pos[2], this.hint); this.hint = near.d < 150 ? near.i : -1;
    this.powder = ease(this.powder, smooth(0, 5, near.d - this.c.half[near.i] - 1), 7, dt); this.off = this.powder > .5; const S = k => lerp(GROOMED[k], POWDER[k], this.powder);
    const axes = () => { const f0 = [Math.cos(this.yaw), 0, Math.sin(this.yaw)], f = V.norm(V.sub(f0, V.mul(n, V.dot(f0, n)))), r = V.cross(f, n); return { f, r, vf: V.dot(this.vel, f), vl: V.dot(this.vel, r) }; };
    let { f, r, vf, vl } = axes(); if (vf * this.ahead < -Math.max(.6, .22 * v)) this.ahead *= -1; // a board has two noses: whichever end leads is the front
    const ec = Math.atan2(vl * this.ahead, vf * this.ahead), N = clamp(this.weight, 3, 26);
    // Edge: a mass on a critically damped spring, with a flick from the ankle so it answers at once
    const w0 = lerp(14, 12, this.powder), want = input.x * lerp(.55, 1, Math.min(1, v / 5)) * (input.jump ? lerp(1, .4, this.charge) : 1), flick = want - (this.want ?? want); this.want = want;
    this.edgeV += .55 * w0 * flick * (this.edge * flick >= 0 ? 1 : .3) + (w0 * w0 * (want - this.edge) - 2 * w0 * this.edgeV) * dt; this.edge = clamp(this.edge + this.edgeV * dt, -1, 1);
    const e = Math.abs(this.edge), held = want * Math.sign(this.edge) > .25; this.engage = ease(this.engage, held ? e * smooth(2.5, 7.5, v) : 0, held ? 1.5 : 5, dt);
    this.brake = ease(this.brake, input.brake && v > .4 ? 1 : 0, 8, dt); this.braking = this.brake > .3;
    // Leaning forward into a turn puts all the weight on the edge: it bites, tightens and stops skidding
    this.bite = ease(this.bite, (input.tuck ? 1 : 0) * smooth(.32, .68, Math.abs(input.x)) * smooth(2.2, 5, v) * (1 - this.brake), 5, dt);
    // Sidecut radius, tightening as the turn is held, and limited by what the snow can hold
    const hold = S('grip') * (.3 + 1.28 * e) * (1 + .32 * this.bite) * N * (1 + .35 * smooth(18, 42, v));
    const radius = (lerp(26, 8 * Math.cos(1.05 * e) + 1.6, Math.min(1, e * 1.15)) + v * v * .022) * lerp(1.22, .84, this.engage) * (1 - .32 * this.bite);
    let om = Math.sign(this.edge) * Math.min(v / radius, 1.1 * hold / Math.max(v, 1.2)) * smooth(0, .1, e);
    om += input.x * clamp(1 - v / 4, 0, 1) * 2.3; const early = clamp(want - this.edge, -1.3, 1.3) * smooth(2.5, 6.8, v); om += .95 * early; // feet steer before the edge catches
    if (this.brake > .05) { this.brakeSide ||= Math.abs(ec) > .3 ? Math.sign(ec) : Math.sign(input.x) || -1; om = lerp(om, clamp((ec - this.brakeSide * 1.3) * 6.5, -6, 6), smooth(0, .55, this.brake)); }
    else { this.brakeSide = 0; const flat = Math.min(1, e * 1.6); om += clamp(ec * 3.4, -3, 3) * (1 - flat) * smooth(1, 4, v) + clamp(ec * 2.2, -2, 2) * flat * smooth(.45, 1, Math.abs(ec)); }
    this.yawRate = ease(this.yawRate, om, 12, dt); this.yaw += this.yawRate * dt; ({ f, r, vf, vl } = axes());
    // Sideways: the edge holds until it is overpowered or turned too far across, then it scrapes
    const side = Math.abs(vl), scrape = (S('skid') + .175 * (1 - smooth(1.5, 7, side)) * (S('grip') - S('skid'))) * (.62 + .7 * Math.max(e, this.brake)) * N;
    const aL = Math.min(lerp(Math.min(hold, side / dt * .6), scrape, Math.max(smooth(.5, 2.6, side) * smooth(.25, 1.1, Math.abs(ec)) * (1 - .85 * this.bite), this.brake * .9)), side / dt);
    this.vel = V.sub(this.vel, V.mul(r, Math.sign(vl) * aL * dt)); const kept = V.len(this.vel); if (this.bite > .01 && kept > 1 && kept < v) this.vel = V.mul(this.vel, 1 + (v / kept - 1) * .8 * this.bite); // a biting edge turns speed without eating it
    this.slip = side; this.angle = ec; this.force = ease(this.force, -Math.sign(vl) * aL, 22, dt);
    // The body leans to balance the turn
    const lean = 1.02 * Math.tanh(this.force / 11.5) * lerp(.6, 1, smooth(4, 13, v)) + .12 * early; this.rollV += (169 * (lean - this.roll) - 26 * this.rollV) * dt; this.roll += this.rollV * dt; this.lean = this.roll / .75;
    // Powder: slow boards sink, fast ones plane; load and braking dig in
    const sink = S('depth') * (1.08 - .72 * smooth(2, 15, v)) * (1 + .5 * e + .7 * this.brake) * clamp(N / G, .2, 3) ** .75; this.sink = ease(this.sink, sink, this.sink < sink ? 13 : 1.2 + v * .4, dt);
    this.carve(dt, want, v, n);
    // Along the board: glide friction, ploughing, air, then the pull of the hill
    this.tuck = ease(this.tuck, input.tuck ? 1 - .6 * this.bite - this.brake * .4 : 0, 6, dt); this.wind = ease(this.wind, input.tuck ? .4 : 1, input.tuck ? .55 : .7, dt); this.push = ease(this.push, input.tuck ? this.wind : 0, 14, dt);
    const drag = S('friction') * (1 + .5 * e) * (1 - .38 * Math.max(this.tuck, this.bite)) * N + S('plough') * (1.4 + .05 * v * v) * (this.sink / S('depth')) ** 1.2 + .0059 * lerp(1, .45, this.tuck * (input.boost ? .5 : 1)) * v * v;
    this.vel = V.mul(this.vel, Math.max(0, 1 - drag * dt / Math.max(v, .5)));
    const a = this.c.points[near.i], b = this.c.points[Math.min(near.i + 4, this.c.points.length - 1)], tan = this.c.tan[near.i], grade = clamp((a[1] - b[1]) / 16, 0, .6), down = v > 1 ? clamp((this.vel[0] * tan[0] + this.vel[2] * tan[1]) / v, 0, 1) : 0;
    let pull = (G * grade * lerp(1.1, .2, smooth(8, 34, v)) + 5 * this.push * smooth(.01, .1, grade) * (1 - smooth(13, 28, v))) * down * (1 - this.brake); if (v < 6 && !input.brake) pull += 3.2; if (input.boost) pull += 10 * (1 - this.brake);
    this.vel = V.add(this.vel, V.mul(f, this.ahead * pull * dt));
  }
  /** Legs load through a turn. Releasing a clean one while pointing downhill springs forward; a skidded one gives nothing back. */
  carve(dt, want, v, n) {
    const e = Math.abs(this.edge), sg = Math.sign(this.edge), dir = Math.atan2(this.vel[2], this.vel[0]), d = wrap(dir - (this.dir ?? dir)); this.dir = dir; let t = this.turn;
    if (t && (want * t.sg < .45 * t.max || sg !== t.sg || this.brake > .3)) {
      const steep = Math.hypot(n[0], n[2]), fall = steep > .03 ? (this.vel[0] * n[0] + this.vel[2] * n[2]) / (steep * Math.max(v, .5)) : 1;
      const q = smooth(.24, .52, t.t) * smooth(.2, .65, t.arc) * (1 - smooth(1.9, 2.8, t.arc)) * (1 - smooth(.1, .32, t.skid / t.t)) * smooth(.4, .8, t.max) * smooth(3, 7, v) * smooth(-.1, .6, fall) * (1 - this.brake);
      if (q > .12) this.kick = { t: 0, dv: q * (.5 + .096 * v) * (1 - smooth(18, 27, v)) }; if (this.load > .12) this.spring = Math.min(1, this.load * 1.25) * (.7 + .3 * q); this.turn = t = null; this.springT = 0;
    }
    if (!t && e > .25 && v > 3 && want * sg > .25) t = this.turn = { sg, t: 0, arc: 0, skid: 0, max: 0 };
    if (t) { t.t += dt; t.arc += t.sg * d; t.max = Math.max(t.max, e); t.skid += dt * Math.min(1, this.slip / Math.max(v, 1)); }
    const load = t ? e * smooth(2.5, 7.5, v) * (.4 + .6 * smooth(0, .5, t.t)) * (.66 + .34 * smooth(2.5, 10, Math.abs(this.force))) : 0; this.load = ease(this.load, load, load > this.load ? 7 : 12, dt);
    this.springT = (this.springT ?? 9) + dt; this.rebound = ease(this.rebound, this.spring * smooth(0, .1, this.springT) * (1 - smooth(.27, .62, this.springT)), 26, dt);
    const k = this.kick; if (k) { const s = Math.sin(Math.PI * Math.min(1, k.t / .4)); k.t += dt; if (v > 1) this.vel = V.mul(this.vel, 1 + k.dv * 5 * s * s * dt / v); if (k.t >= .4) this.kick = null; }
  }
  /** In the air: keep the spin, or steer it. Left alone, the board lines up with where he is going, either end first. Only a jump he asked for spins freely. */
  drift(dt, input) {
    this.air += dt; this.slip = 0; this.turn = null; this.charge = 0; const sp = Math.hypot(this.vel[0], this.vel[2]); let off = sp > 1 ? wrap(Math.atan2(this.vel[2], this.vel[0]) - this.yaw) : 0; if (Math.abs(off) > Math.PI / 2) off = wrap(off + Math.PI);
    this.yawRate = ease(this.yawRate, input.x && this.popped ? input.x * 3.6 : off * 3.2 + input.x * .7, input.x ? 5 : 4, dt); this.yaw += this.yawRate * dt; this.edge = ease(this.edge, 0, 5, dt); this.edgeV = 0; this.want = 0; this.roll = ease(this.roll, input.x * .25, 4, dt); this.rollV = 0; this.lean = this.roll / .75; this.load = ease(this.load, 0, 8, dt); this.weight = ease(this.weight, 3, 10, dt); this.sink = ease(this.sink, 0, 12, dt); this.dir = undefined; this.brake = ease(this.brake, 0, 8, dt); this.braking = false;
  }
  /** Scripted step used by the cinematic. */
  follow(s, dt) {
    const a = this.c.at(s), k = riderLine(s), kd = 7 / 34 * Math.cos(s / 34) + 4 / 77 * Math.cos(s / 77 + 1), p = V.add(a.p, V.mul(a.side, k)); this.pos = [p[0], this.w.height(p[0], p[2]), p[2]];
    const d = V.norm(V.add(a.d, V.mul(a.side, kd))); this.yaw = Math.atan2(d[2], d[0]); this.vel = V.mul(d, 32); this.lean = -Math.sin(s / 34) * .6; this.crouch = .35 + .35 * Math.abs(this.lean); this.slip = 1 + 3 * Math.abs(this.lean); this.edge = clamp(this.lean * 1.5, -1, 1); this.angle = -this.lean * .16; this.sink = .03; this.weight = G; this.powder = this.brake = 0; this.ahead = 1; this.off = this.braking = this.grind = false; this.crash = 0; this.n = this.w.normal(p[0], p[2]); this.air = 0;
    // Ballistic arc off any kicker on his line
    for (const q of KICKERS) { const u = s - q.s + 1.5; if (u > 0 && u < 60 && Math.abs(riderLine(q.s) - q.v) < q.w) { const b = this.c.at(q.s - 1.5), l = V.add(b.p, V.mul(b.side, q.v)), y = this.w.height(l[0], l[2]) + u * .16 - 4.9 * (u / 33) ** 2; if (y > this.pos[1] + .05) { this.air = u / 33; this.pos[1] = y; this.crouch = .95; this.lean *= .4; this.n = [0, 1, 0]; } } }
    if (dt) this.effects(dt, !this.air);
  }
  /** Checks trees and everything built along the way from `from`, in steps short enough that nothing is skipped at speed.
   *  Tree data lives on the GPU; fetch just the 3x3 tiles around the rider. */
  collide(from = this.pos) {
    const tx = Math.floor((this.pos[0] + WORLD / 2) / TILE), tz = Math.floor((this.pos[2] + WORLD / 2) / TILE), key = tz * TILES + tx;
    if (key !== this.key && !this.busy && tx > 0 && tz > 0 && tx < TILES - 1 && tz < TILES - 1) { this.busy = true; const g = this.w.gpu, S = SLOTS * 8, b = g.buffer(S * 9 + 144, 9), e = g.device.createCommandEncoder(), ids = []; for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) { const t = key + z * TILES + x; e.copyBufferToBuffer(this.w.trees, t * S, b, ids.length * S, S); e.copyBufferToBuffer(this.w.tiles, t * 16, b, S * 9 + ids.length * 16, 16); ids.push(t); } g.queue.submit([e.finish()]);
      b.mapAsync(1).then(() => { const u = new Uint32Array(b.getMappedRange()), o = []; ids.forEach((t, i) => { const n = u[(S * 9 + i * 16) / 4 + 2]; for (let k = 0; k < n; k++) { const q = i * SLOTS * 2 + k * 2, a = u[q], c = u[q + 1]; o.push([(t % TILES) * TILE - WORLD / 2 + (a & 4095) / 4095 * TILE, Math.floor(t / TILES) * TILE - WORLD / 2 + (a >> 12 & 4095) / 4095 * TILE, (c >> 16 & 255) / 255 * 1.3 + .2, (c & 65535) / 65535 * 3200 - 200]); } }); this.near = o; b.destroy(); this.key = key; this.busy = false; }).catch(() => { this.busy = false; }); }
    const to = this.pos, n = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[2] - from[2]) / .25));
    for (let k = 1; k <= n; k++) {
      const p = V.lerp(from, to, k / n); let hit = false;
      for (const t of this.near ?? []) { const x = p[0] - t[0], z = p[2] - t[1], r = .1 + .4 * t[2]; if (x * x + z * z > (r + .3) ** 2) continue; const o = { shape: 'pole', kind: 'tree', at: [t[0], t[3], t[1]], r, y0: t[3] - 2, y1: t[3] + t[2] * 13 }, c = touch(o, p, this.vel); if (c) hit = this.strike(o, c, p) || hit; }
      for (const o of this.w.solids?.near(p[0], p[2]) ?? []) { const c = touch(o, p, this.vel); if (c) hit = this.strike(o, c, p) || hit; }
      if (hit) { const h = this.w.height(this.pos[0], this.pos[2]); if (this.pos[1] < h) this.pos[1] = h; return; }
    }
  }
  /** One contact. Returns true if it stopped or turned him. Speed straight into it decides between a knock and a fall. */
  strike(o, { n, depth }, p) {
    const m = MATERIALS[o.kind], into = -V.dot(this.vel, n), speed = V.len(this.vel);
    if (o.kind === 'flex') { if ((o.bend ?? 0) < .25 && speed > 1) { this.w.solids.strike(o, this.vel); this.vel = V.mul(this.vel, .96); this.rollV += (this.R() - .5) * 3; this.impact = { kind: 'flex', force: clamp(speed / 20, .2, 1) }; } return false; }
    this.pos = V.add(p, V.mul(n, depth + .005)); if (into <= 0) return true;
    const along = V.add(this.vel, V.mul(n, into)), slide = V.len(along); this.vel = V.add(V.mul(along, Math.max(0, 1 - m.rub * into / Math.max(slide, 1))), V.mul(n, into * m.bounce));
    if (into > .8) this.impact = { kind: o.kind, force: clamp(into / 14, .08, 1) };
    if (this.crash > 0) return true;
    if (into > m.limit) { this.crash = 1.3 + Math.min(.9, into * .04); this.fall = 0; this.fallSide = Math.sign(n[0] * -Math.sin(this.yaw) + n[2] * Math.cos(this.yaw)) || 1; this.vel[1] += Math.min(3.2, into * .16); this.grind = false; this.turn = this.kick = null; this.burst(30 + into * 2); }
    else if (into > .8) { // stays up: knocked off balance, and the board swings to run along it
      const k = into / m.limit, right = -Math.sin(this.yaw) * n[0] + Math.cos(this.yaw) * n[2]; this.rollV += Math.sign(right || 1) * Math.min(7, 9 * k); this.load = Math.max(this.load, .6 * k); this.burst(4 + 10 * k);
      let turn = slide > .5 ? wrap(Math.atan2(this.vel[2], this.vel[0]) - this.yaw) : 0; if (Math.abs(turn) > Math.PI / 2) turn = wrap(turn + Math.PI); this.yaw += turn * .5; this.turn = null;
    }
    return true;
  }
  puff(x, y, z, vx, vy, vz, r, life, a) { const i = (this.pn < PUFFS ? this.pn++ : this.R() * PUFFS | 0) * 9; this.pf.set([x, y, z, vx, vy, vz, r, life, a], i); }
  /** Snow thrown up in a crown by a landing or a fall. */
  burst(n) { const p = this.pos, soft = lerp(.7, 1.3, this.powder); for (let i = 0; i < n * 3; i++) { const t = this.R() * 6.283, k = (1.2 + this.R() * 3.4) * soft, mist = i % 3 === 0; this.puff(p[0] + Math.cos(t) * .3, p[1] + .05, p[2] + Math.sin(t) * .3, this.vel[0] * .45 + Math.cos(t) * k, (mist ? .8 : 1.4) + this.R() * 2.8 * soft, this.vel[2] * .45 + Math.sin(t) * k, mist ? .14 + this.R() * .2 : .018 + this.R() * .035, .5 + this.R() * .8, mist ? .3 : .85); } }
  /** Moves the spray: grains fall in arcs, mist is stopped by the air and hangs. */
  fly(dt) {
    const q = this.pf; let n = 0;
    for (let i = 0; i < this.pn; i++) { const o = i * 9, mist = q[o + 6] > .08, k = Math.exp(-(mist ? 2.6 : .7) * dt); if ((q[o + 7] -= dt) <= 0) continue; q[o + 3] *= k; q[o + 5] *= k; q[o + 4] = q[o + 4] * k - (mist ? 1.3 : 9) * dt; q[o] += q[o + 3] * dt; q[o + 1] += q[o + 4] * dt; q[o + 2] += q[o + 5] * dt; if (mist) q[o + 6] += dt * .42; if (n !== i) q.copyWithin(n * 9, o, o + 9); n++; }
    this.pn = n;
  }
  /** Spray from the working edge, and the track pressed into the snow. */
  effects(dt, ground) {
    const v = V.len(this.vel); this.fly(dt);
    if (ground && v > .3) {
      const d = V.norm([this.vel[0], 0, this.vel[2]]), right = [-d[2], 0, d[0]], f = [Math.cos(this.yaw), 0, Math.sin(this.yaw)], e = Math.abs(this.edge), out = -(Math.sign(this.edge) || 1);
      const kick = this.brake > .3 && this.slip > 1 ? 0 : 1, S = lerp(GROOMED.spray, POWDER.spray, this.powder), amount = S * (this.slip * .62 * (.4 + e + this.brake) + v * e * .2 * smooth(3, 9, v) + v * (.02 + .16 * this.powder)) * Math.min(2, this.weight / G);
      this.acc = Math.min(120, (this.acc ?? 0) + dt * amount * 330);
      while (this.acc > 1) {
        this.acc--; const mist = this.R() < .2 + .16 * this.powder, along = (this.R() - .75) * .8 * this.ahead, x = this.pos[0] + f[0] * along + right[0] * out * .12 * kick, z = this.pos[2] + f[2] * along + right[2] * out * .12 * kick, side = kick * out * (.5 + this.R() * (1.1 + .22 * v * e + .35 * this.slip)) + (this.R() - .5) * .8, fwd = v * (kick ? .3 + .25 * this.R() : .55 + .4 * this.R()), up = .5 + this.R() * (1 + .13 * v * e + .22 * this.slip + .8 * this.powder);
        this.puff(x, this.pos[1] + .04, z, d[0] * fwd + right[0] * side, mist ? up * .7 : up, d[2] * fwd + right[2] * side, mist ? .09 + this.R() * .12 : .012 + this.R() * .026, mist ? .5 + this.R() * .9 : .3 + this.R() * .6, mist ? .08 + .03 * this.powder : .8);
      }
      this.stamp(d, right);
    } else if (!ground) this.lastStamp = null;
    const last = this.trail.at(-1), f = [Math.cos(this.yaw), 0, Math.sin(this.yaw)]; if (!last || Math.hypot(last.p[0] - this.pos[0], last.p[2] - this.pos[2]) > .7) { this.trail.push({ p: [...this.pos], s: [-f[2], 0, f[0]], g: ground, w: this.lastStamp?.w ?? .16 }); if (this.trail.length > 900) this.trail.shift(); }
  }
  /** One slice across the track. On edge it is a narrow slot; sideways it is as wide as the board is long. */
  stamp(d, right) {
    const q = this.lastStamp; if (q && Math.hypot(q.x - this.pos[0], q.z - this.pos[2]) < .09) return;
    const e = Math.abs(this.edge), across = Math.abs(Math.sin(this.angle)), skid = smooth(.12, .7, across), P = this.powder, w = lerp(.135, .75, across) * lerp(1, .72, e * (1 - skid) * (1 - P)) + .03 * P;
    const s = { x: this.pos[0], z: this.pos[2], rx: right[0], rz: right[2], w, depth: Math.min(.3, (this.sink * lerp(1.1, .95, P) + .05 * e * (1 - P)) * (1 - .4 * skid * (1 - P)) + .008), berm: Math.min(.16, .012 + .05 * P + (.05 + .05 * P) * Math.max(e, skid) * Math.min(1.5, this.weight / G)), side: -Math.sign(this.edge) * smooth(.08, .4, e), join: !!q };
    this.stamps.push(s); this.lastStamp = s; if (this.stamps.length > STAMPS) { this.stamps.splice(0, 1000); this.stampBase += 1000; }
  }
  /** Which way his feet-to-head axis points while he falls: over sideways, then rolling, and lying down once he stops. */
  fallen() { const a = Math.min(1.45, this.fall * 1.6) + Math.max(0, this.fall - .9), done = smooth(.7, .1, this.crash), lie = Math.round((a - 1.45) / Math.PI) * Math.PI + 1.45, t = lerp(a, lie, done) * this.fallSide, r = [-Math.sin(this.yaw), 0, Math.cos(this.yaw)]; return V.norm(V.add(V.mul(r, Math.sin(t)), [0, Math.cos(t), 0])); }
  /** Builds this frame's vertex data for the renderer. */
  mesh() {
    const n = this.crash > 0 ? this.fallen() : this.n, f0 = [Math.cos(this.yaw), 0, Math.sin(this.yaw)], f = V.norm(V.sub(f0, V.mul(n, V.dot(f0, n)))), s0 = V.cross(f, n), tilt = this.lean * .75, u = V.norm(V.add(V.mul(n, Math.cos(tilt)), V.mul(s0, Math.sin(tilt)))), s = V.cross(f, u), c = this.crouch, pos = V.add(this.pos, [0, this.crash > 0 ? .22 + 1.1 * Math.max(0, -n[1]) : -Math.min(.09, this.sink * .6), 0]), at = (x, y, z) => V.add(pos, V.add(V.mul(f, x), V.add(V.mul(u, y), V.mul(s, z))));
    // The board rolls a little further onto its edge than the body does, and pivots on that edge
    const edge = tilt + (this.crash > 0 ? 0 : this.edge * .22), ub = V.norm(V.add(V.mul(n, Math.cos(edge)), V.mul(s0, Math.sin(edge)))), sb = V.cross(f, ub), lift = Math.abs(Math.sin(edge)) * .13, deck = (x, y, z) => V.add(V.add(pos, V.mul(n, lift)), V.add(V.mul(f, x), V.add(V.mul(ub, y), V.mul(sb, z)))), curl = -tilt * .16;
    // A capsule: six rings of eight points, worked out once each and shared by the triangles between them. Reuses one buffer.
    const o = this.body ??= new Float32Array(60000), ring = this.rings ??= new Float32Array(6 * 9 * 6); let used = 0;
    const cap = (a, b, ra, rb, col) => {
      const ax = V.norm(V.sub(b, a)), p = V.norm(V.cross(Math.abs(ax[1]) < .9 ? [0, 1, 0] : [1, 0, 0], ax)), q = V.cross(ax, p);
      for (let r = 0, w = 0; r < 6; r++) { const c = r < 3 ? a : b, R = r < 3 ? ra : rb, wide = RING_W[r], up = RING_UP[r]; for (let i = 0; i < 9; i++) { const C = COS8[i] * wide, S = SIN8[i] * wide; for (let k = 0; k < 3; k++) { const d = p[k] * C + q[k] * S + ax[k] * up; ring[w + k] = c[k] + d * R; ring[w + 3 + k] = d; } w += 6; } }
      const put = at => { for (let k = 0; k < 6; k++) o[used + k] = ring[at + k]; for (let k = 0; k < 4; k++) o[used + 6 + k] = col[k]; used += 10; };
      for (let k = 0; k < 5; k++) for (let i = 0; i < 8; i++) { const A = (k * 9 + i) * 6, B = A + 6, C = A + 54, D = C + 6; put(A); put(B); put(C); put(B); put(D); put(C); }
    };
    const hip = at(-.05, .86 - c * .28, -.14 * c), chest = at(.04, 1.36 - c * .42, .12 * c + curl), head = at(.12, 1.68 - c * .46, .16 * c + curl * 1.6), kF = at(.3, .5 - c * .1, .16 * c), kB = at(-.3, .5 - c * .1, .16 * c), aF = deck(.27, .12, 0), aB = deck(-.27, .12, 0);
    for (const z of [-.09, 0, .09]) { cap(deck(-.6, .05, z), deck(.6, .05, z), .04, .04, BOARD); cap(deck(.6, .05, z), deck(.78, .12, z * .7), .04, .03, BOARD); cap(deck(-.6, .05, z), deck(-.78, .12, z * .7), .04, .03, BOARD); }; cap(aF, kF, .085, .1, BLACK); cap(kF, hip, .1, .13, BLACK); cap(aB, kB, .085, .1, BLACK); cap(kB, hip, .1, .13, BLACK);
    cap(hip, chest, .17, .2, RED); const hF = at(.62, 1.1 - c * .3, .22 - tilt * .3), hB = at(-.58, 1.12 - c * .3, .18 + tilt * .3), eF = at(.36, 1.12 - c * .36, .1), eB = at(-.32, 1.14 - c * .36, .08); cap(chest, eF, .1, .075, RED); cap(eF, hF, .075, .055, RED); cap(chest, eB, .1, .075, RED); cap(eB, hB, .075, .055, RED); cap(hF, hF, .07, .07, BLACK); cap(hB, V.add(hB, [0, .01, 0]), .07, .07, BLACK);
    cap(head, V.add(head, V.mul(u, .06)), .125, .135, RED); cap(V.add(head, V.mul(f, .07)), V.add(head, V.add(V.mul(f, .075), V.mul(u, .05))), .085, .085, GOG); cap(V.add(head, V.mul(u, -.12)), head, .06, .07, SKIN);
    const q = this.trail, T = this.ribbon ??= new Float32Array(900 * 60); let t = 0;
    const put = (e, k, al) => { const p = e.edge ??= [-1, 1].flatMap(k => { const x = e.p[0] + e.s[0] * k * e.w, z = e.p[2] + e.s[2] * k * e.w; return [x, this.w.height(x, z) + .05, z]; }), c = k < 0 ? 0 : 3; T[t] = p[c]; T[t + 1] = p[c + 1]; T[t + 2] = p[c + 2]; T[t + 3] = 0; T[t + 4] = 1; T[t + 5] = 0; T[t + 6] = k; T[t + 7] = 1; T[t + 8] = 0; T[t + 9] = al; t += 10; };
    for (let i = 1; i < q.length; i++) { const a = q[i - 1], b = q[i]; if (!a.g || !b.g || Math.hypot(a.p[0] - b.p[0], a.p[2] - b.p[2]) > 4) continue; const m = Math.min(1, (i - 1) / 120) * .5, n = Math.min(1, i / 120) * .5; put(a, -1, m); put(a, 1, m); put(b, -1, n); put(a, 1, m); put(b, 1, n); put(b, -1, n); }
    const pf = this.out ??= new Float32Array(PUFFS * 5), q9 = this.pf; for (let i = 0; i < this.pn; i++) { const o = i * 9, k = i * 5; pf[k] = q9[o]; pf[k + 1] = q9[o + 1]; pf[k + 2] = q9[o + 2]; pf[k + 3] = q9[o + 6]; pf[k + 4] = q9[o + 8] * Math.min(1, q9[o + 7] * 2.5); }
    return { actor: o.subarray(0, used), trail: T.subarray(0, t), puff: pf.subarray(0, this.pn * 5), stamps: this.stamps, stampBase: this.stampBase, rider: [this.pos[0], this.pos[1] + .7, this.pos[2], 1] };
  }
}
