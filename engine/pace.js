const SLOWEST = 17.5; // ms: never settle for less than about 60 fps
/**
 * Keeps frames evenly spaced on fast screens. A steady 60 fps looks smoother than one that flips between 120 and 60,
 * so when a 120 Hz screen cannot be kept up with, this shows every second frame instead, and tries again later.
 */
export class Pacer {
  constructor() { this.every = 1; this.gaps = []; this.skipped = 0; this.since = 0; this.late = 0; this.bad = 0; this.good = 0; this.wait = 10000; this.rest = 0; this.period = null; }
  /** ms: time since the last screen refresh. Returns the time since the last frame drawn if this one should be drawn, or 0 to skip it. */
  tick(ms) {
    if (ms > 250) { this.gaps.length = this.skipped = 0; this.since = 0; this.bad = 0; return ms; } // hidden tab or a long stall
    this.gaps.push(ms); if (this.gaps.length > 60) this.gaps.shift();
    // The screen's own period: a missed refresh only ever makes a gap longer, so look at the short ones
    if (this.gaps.length >= 30) { const s = [...this.gaps].sort((a, b) => a - b).slice(3, 12), p = s.reduce((a, b) => a + b, 0) / s.length; this.period = this.period === null || p < this.period ? p : this.period + (p - this.period) * .01; }
    this.since += ms; if (++this.skipped < this.every && this.since < this.every * (this.period ?? ms) * .9) return 0;
    const gap = this.since; this.since = this.skipped = 0; if (this.period !== null) this.#judge(gap); return gap;
  }
  #judge(gap) {
    const want = this.period * this.every, k = 1 - Math.exp(-gap / 800); this.late += ((gap > want + this.period * .5 ? 1 : 0) - this.late) * k;
    const slower = this.period * (this.every + 1) <= SLOWEST;
    // Give the tree detail time to adjust first
    this.bad = this.late > .12 && slower ? this.bad + gap : 0; this.good = this.late < .05 ? this.good + gap : 0;
    if (this.bad > (this.retried ? 1200 : 2500)) { this.wait = this.retried ? Math.min(this.wait * 2, 160000) : 10000; this.every++; this.#settle(); this.retried = false; }
    else if (this.every > 1 && (this.rest += gap) > this.wait) { this.every--; this.#settle(); this.retried = true; }
    else if (this.retried && this.good > 10000) this.retried = false;
  }
  #settle() { this.late = this.bad = this.good = this.rest = 0; }
  /** GPU time a frame may take, given the most we would like to spend at 60 fps. */
  budget(most) { return this.period === null ? most : Math.min(most, this.period * this.every * .85); }
}
