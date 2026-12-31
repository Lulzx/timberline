import { rng, V } from './math.js';
import { TREE_H, VARIANTS, SECTIONS, LEVELS, CLUSTER, FULL, MID } from './config.js';
/**
 * Snow-laden conifers as opaque "clumps" (small leaf-shaped patches). Each variant is split into
 * 16 equal spatial sections, each section into 8 refinement clusters of 32 clumps. A prefix of any
 * section is a valid coarser version of it, so detail is a continuous function of screen size.
 */
export function buildTrees() {
  const fine = Math.sqrt(2560 / FULL); // clump scale that keeps total foliage area independent of clump count
  const near = new Float32Array(VARIANTS * FULL * 8), mid = new Float32Array(VARIANTS * MID * 8), bounds = new Float32Array(VARIANTS * SECTIONS * 4);
  for (let v = 0; v < VARIANTS; v++) {
    const R = rng(101 + v * 77), shape = [{ r: 2.7, p: .8, d: .35 }, { r: 2.25, p: .72, d: .5 }, { r: 3.0, p: .95, d: .3 }, { r: 2.45, p: .66, d: .42 }][v], cl = [];
    const whorls = 30, golden = 2.399963;
    const branches = []; for (let w = 0; w < whorls; w++) { const t0 = .05 + .93 * Math.pow(w / (whorls - 1), .95), n = 6 + (w % 2); for (let b = 0; b < n; b++) { const t = Math.min(.985, t0 + (R() - .5) * .035), prof = Math.pow(1 - t, shape.p) * Math.min(1, .72 + t * 3); branches.push({ t, a: w * golden + b / n * Math.PI * 2 + (R() - .5) * .6, len: shape.r * prof * (.72 + R() * .5) + .12, droop: shape.d * (.7 + R() * .6) }); } }
    const total = branches.reduce((s, b) => s + b.len * (b.len + .55), 0);
    while (cl.length < FULL * 1.02) for (const b of branches) {
      let want = FULL * b.len * (b.len + .55) / total; let c = Math.floor(want) + (R() < want % 1 ? 1 : 0);
      for (; c > 0; c--) {
        const u = Math.pow(R(), .62), rad = b.len * (.14 + .86 * u), spread = (R() - .5) * (1.0 - u * .55) * Math.min(1.5, .35 + b.len * .5), ca = Math.cos(b.a), sa = Math.sin(b.a);
        const lift = .22 * b.len * u - b.droop * b.len * u * u * 1.15, y = b.t * TREE_H + lift - Math.abs(spread) * .22 + (R() - .5) * .16;
        const pos = [ca * rad - sa * spread, Math.max(.15, y), sa * rad + ca * spread];
        const sgn = Math.sign(spread) || 1, yaw = b.a + sgn * (.25 + R() * .75) * Math.min(1, Math.abs(spread) * 2.4), down = -.18 - b.droop * u * .9 - R() * .35;
        const dir = V.norm([Math.cos(yaw), down, Math.sin(yaw)]), under = R() < .2;
        cl.push({ pos: under ? [pos[0], pos[1] - .16, pos[2]] : pos, dir, len: fine * (.5 + R() * .34) * (.62 + .38 * Math.min(1, b.len / 1.4)), wid: fine * (.25 + R() * .15), snow: under ? .06 + R() * .15 : .55 + R() * .45, ao: Math.min(1, .22 + .78 * Math.pow(rad / b.len, 1.4)) * (.72 + .28 * b.t), rnd: R(), kind: 0 });
      }
    }
    while (cl.length > FULL) cl.splice(R() * cl.length | 0, 1);
    // Equal-count spatial sections: 8 height bands x 2 halves
    cl.sort((a, b) => a.pos[1] - b.pos[1]); const secs = [], per = FULL / 8;
    for (let h = 0; h < 8; h++) { const s = cl.slice(h * per, (h + 1) * per), a = h * .8, q = c => c.pos[0] * Math.cos(a) + c.pos[2] * Math.sin(a); s.sort((x, y) => q(x) - q(y)); secs.push(s.slice(0, per / 2), s.slice(per / 2)); }
    secs.forEach((s, si) => {
      for (let i = s.length - 1; i > 0; i--) { const j = R() * (i + 1) | 0; [s[i], s[j]] = [s[j], s[i]]; }
      // Best-candidate ordering of the coarse prefix keeps every LOD evenly covered
      for (let i = 1; i < CLUSTER * 2; i++) { let best = i, bd = -1; for (let c = 0; c < 10; c++) { const j = i + (R() * (s.length - i) | 0); let d = 1e9; for (let k = Math.max(0, i - 24); k < i; k++) d = Math.min(d, V.len(V.sub(s[j].pos, s[k].pos))); d *= .55 + .45 * s[j].snow + .4 * s[j].ao; if (d > bd) { bd = d; best = j; } } [s[i], s[best]] = [s[best], s[i]]; }
      if (si < 12 && si % 2 === 0) { const h0 = si / 12 * .86; s[0] = { pos: [0, (h0 + .075) * TREE_H, 0], dir: [0, 1, 0], len: TREE_H * .17, wid: .2 * (1 - h0), snow: 0, ao: .55, rnd: .5, kind: 1 }; }
      let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const c of s) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], c.pos[k]); hi[k] = Math.max(hi[k], c.pos[k]); }
      const c = V.mul(V.add(lo, hi), .5); let r = 0; for (const q of s) r = Math.max(r, V.len(V.sub(q.pos, c)) + (q.kind ? 0 : q.len)); bounds.set([...c, r], (v * SECTIONS + si) * 4);
      s.forEach((c, i) => put(near, v * FULL + si * LEVELS * CLUSTER + i, c));
    });
    for (let i = 0; i < CLUSTER; i++) secs.forEach((s, si) => put(mid, v * MID + i * SECTIONS + (si * 7) % SECTIONS, s[i]));
  }
  const all = new Float32Array(near.length + mid.length); all.set(near); all.set(mid, near.length);
  return { clumps: all, bounds };
}
const u8 = x => Math.max(0, Math.min(255, Math.round(x * 255)));
function put(a, i, c) { a.set([...c.pos, c.len, ...c.dir], i * 8); new Uint32Array(a.buffer, (i * 8 + 7) * 4, 1)[0] = (u8(c.wid) | u8(c.snow) << 8 | u8(c.ao) << 16 | ((c.rnd * 127) | 0) << 24 | c.kind << 31) >>> 0; }
