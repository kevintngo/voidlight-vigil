// The world's clock, apart from the display's. A blow that lands holds everything still for a few frames (the oldest
// trick there is for weight); the frame loop asks here how much of each real step the world gets.
export const Clock = {
  stop: 0,
  /** Hold the world nearly still for `s` seconds. */
  hitstop(s: number): void { if (s > this.stop) this.stop = s; },
  /** The world's share of a step of `dt` real seconds. */
  step(dt: number): number {
    if (this.stop <= 0) return dt;
    const held = Math.min(this.stop, dt);
    this.stop -= dt;
    return dt - held * 0.94;
  },
};
