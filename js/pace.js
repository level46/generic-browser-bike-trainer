// How fine the ride view is drawn: as fine as this device can do smoothly. Every picture reports how long it took; the answer
// says when something has to change. Some screens show only 30 pictures a second, whatever one does (battery saver): a coarser
// picture gains nothing there, so after two tries without effect the fine one comes back and stays.
export const STEPS = [1, 0.8, 0.64, 0.5];
const WINDOW = 60, SKIP = 20, SLOW = 20.5, GAIN = 0.92;
export class Pace {
  constructor() { this.reset(); }
  /** a new look or size: begin again with the finest picture */
  reset() { this.step = 0; this.shadows = true; this.held = 0; this.from = null; this.rest(); }
  /** the first pictures after a change or a pause say nothing */
  rest() { this.skip = SKIP; this.sum = this.n = 0; }
  /** share of the full fineness */
  get share() { return STEPS[this.step]; }
  /** ms since the last picture; true when the fineness or the shadows have changed */
  frame(ms) {
    if (!(ms > 0) || ms > 400) return false;
    if (this.skip > 0) { this.skip--; return false; }
    this.sum += ms;
    if (++this.n < WINDOW) return false;
    const mean = this.sum / this.n;
    this.sum = this.n = 0;
    if (this.from && mean < this.from.mean * GAIN) this.from = null; // that helped
    if (mean <= SLOW || (this.held && mean < this.held * 1.3)) { this.from = null; return false; }
    if (this.from && this.step - this.from.step >= 2) { // two steps coarser and no faster: it is the screen, not the drawing
      this.step = this.from.step; this.held = this.from.mean; this.from = null; this.rest();
      return true;
    }
    if (this.step < STEPS.length - 1) { this.from ??= { step: this.step, mean }; this.step++; } else if (this.shadows && mean > 30) { this.shadows = false; this.from = null; } else return false;
    this.rest();
    return true;
  }
}
