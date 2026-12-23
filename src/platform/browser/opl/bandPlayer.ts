// Plays the band to the speakers: does each event at its exact time, and
// turns the chip's samples into as many as the speakers want. It runs on the
// browser's audio thread (worklet.ts), which gets its orders as messages.
import type { GenMidi } from '../../../core/audio/genmidi';
import type { MusicEvent } from '../../../core/audio/music';
import { Band } from './band';
import { CHIP_RATE } from './operator';

export type Order =
  /** Play on these instruments from now on. */
  | { readonly type: 'bank'; readonly bank: GenMidi }
  /** Do this at `when`, in seconds on the audio clock. These come in order. */
  | { readonly type: 'play'; readonly event: MusicEvent; readonly when: number }
  /** Stop, and forget what was to come. */
  | { readonly type: 'silence' }
  /** Every channel as it was at first. */
  | { readonly type: 'reset' };

/** The height of one voice at its loudest, which we call 1. */
const FULL = 4084;

export class BandPlayer {
  private band: Band | null = null;
  private queue: { event: MusicEvent; when: number }[] = [];
  /** The chip's last two samples, and how far we are from one to the other. */
  private before = 0;
  private after = 0;
  private between = 0;

  tell(order: Order): void {
    switch (order.type) {
      case 'bank':
        this.band = new Band(order.bank);
        break;
      case 'play':
        this.queue.push(order);
        break;
      case 'silence':
        this.queue = [];
        this.band?.silence();
        this.before = this.after = 0;
        break;
      case 'reset':
        this.band?.reset();
    }
  }

  /** Fills `out` with sound for the speakers, `rate` samples a second. `time` is the first one's, on the audio clock. */
  fill(out: Float32Array, time: number, rate: number): void {
    const { band } = this;
    if (!band) return;
    for (let i = 0; i < out.length; i++) {
      while (this.queue.length && this.queue[0]!.when <= time + i / rate) band.play(this.queue.shift()!.event);
      for (this.between += CHIP_RATE / rate; this.between >= 1; this.between--) {
        this.before = this.after;
        this.after = band.next();
      }
      out[i] = (this.before + (this.after - this.before) * this.between) / FULL;
    }
  }
}
