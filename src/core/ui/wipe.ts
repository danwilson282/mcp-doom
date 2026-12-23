// The melt from one screen to the next. Our f_wipe.c.
//
// Vanilla turns both screens on their side first, so that a strip is one run
// of memory, and copies only what moved. We work out each frame from the two
// screens and how far each strip has fallen, so drawing one changes nothing.
import type { Random } from '../math/random';
import { type Framebuffer, SCREENWIDTH } from '../render/Framebuffer';

/** A strip is two pixels wide: vanilla copied them as one 16-bit number. */
const STRIPWIDTH = 2;
/** The longest a strip waits, in tics. */
const MAXDELAY = 15;
/** Below this many rows, a strip speeds up as it falls; from there it's `TOPSPEED` rows a tic. */
const SPEEDUPROWS = 16;
const TOPSPEED = 8;

/**
 * How long each strip waits before it falls: 0 to −15, each at most one
 * from the last. Our `wipe_initMelt`.
 *
 * VANILLA QUIRK: it rolls for all 320 columns, though strips two pixels
 * wide only need the first 160.
 */
export function meltOffsets(rng: Random): number[] {
  const y = [-(rng.mRandom() % 16)];
  for (let i = 1; i < SCREENWIDTH; i++) {
    const r = (rng.mRandom() % 3) - 1;
    y.push(Math.max(-MAXDELAY, Math.min(0, y[i - 1]! + r)));
  }
  return y.slice(0, SCREENWIDTH / STRIPWIDTH);
}

/** One melt, from a screen to another of the same size. */
export class Wipe {
  /** How far each strip has fallen, in rows; below 0, the tics it still waits. */
  private readonly y: number[];
  private readonly from: Uint8Array;
  private readonly to: Uint8Array;
  private readonly height: number;

  /** Copies both screens, so they can be drawn on afterwards. */
  constructor(from: Framebuffer, to: Framebuffer, rng: Random) {
    this.from = from.pixels.slice();
    this.to = to.pixels.slice();
    this.height = to.height;
    this.y = meltOffsets(rng);
  }

  /** One tic: every strip waits, or falls a bit more. Returns whether there was nothing left to do. Our `wipe_doMelt`, without the copying. */
  ticker(): boolean {
    let done = true;
    this.y.forEach((y, i) => {
      if (y >= this.height) return;
      done = false;
      if (y < 0) this.y[i] = y + 1;
      else this.y[i] = Math.min(this.height, y + (y < SPEEDUPROWS ? y + 1 : TOPSPEED));
    });
    return done;
  }

  /** Draws the screen as it is now: in each strip, the new one down to where the old one has slid. */
  drawer(fb: Framebuffer): void {
    const { width } = fb;
    this.y.forEach((y, i) => {
      const top = Math.max(0, y);
      for (let x = i * STRIPWIDTH; x < (i + 1) * STRIPWIDTH; x++) {
        for (let row = 0; row < this.height; row++) {
          const at = row * width + x;
          fb.pixels[at] = row < top ? this.to[at]! : this.from[at - top * width]!;
        }
      }
    });
  }
}
