// One voice of the sound chip: two operators, one pushing the other. The
// OPL2 has nine of these ("channels", though MIDI's channels are something
// else).
import type { VoiceSettings } from '../../../core/audio';
import { CHIP_RATE, type Lfo, Operator } from './operator';

export class FmVoice {
  private readonly modulator = new Operator();
  private readonly carrier = new Operator();
  private settings: VoiceSettings | null = null;
  /** The modulator's last two samples, for feedback: the average of them, or it'd squeal. */
  private last = 0;
  private lastButOne = 0;

  /** Starts a note. */
  start(settings: VoiceSettings, hertz: number): void {
    this.settings = settings;
    this.last = this.lastButOne = 0;
    this.setHertz(hertz);
    this.modulator.keyOn(settings.modulator);
    this.carrier.keyOn(settings.carrier);
  }

  /** Changes the pitch. */
  setHertz(hertz: number): void {
    // The lowest octave it fits in: a bigger fnum is more exact.
    let block = 0;
    let fnum = Math.round((hertz * 2 ** 20) / CHIP_RATE);
    while (fnum > 1023 && block < 7) {
      block++;
      fnum = Math.round((hertz * 2 ** (20 - block)) / CHIP_RATE);
    }
    fnum = Math.min(1023, fnum);
    this.modulator.setPitch(fnum, block);
    this.carrier.setPitch(fnum, block);
  }

  /** Turns down what you hear, 0 to 63 in steps of ¾ dB. The modulator only when it's heard too: otherwise that's its *sound*. */
  setLevel(carrier: number, modulator?: number): void {
    this.carrier.setLevel(carrier);
    if (modulator !== undefined) this.modulator.setLevel(modulator);
  }

  /** Lets the note go: it fades at its own rate. */
  release(): void {
    this.modulator.keyOff();
    this.carrier.keyOff();
  }

  /** Whether there's nothing left to hear. */
  get silent(): boolean {
    return this.carrier.silent && (!this.settings?.additive || this.modulator.silent);
  }

  /** The next sample: −4084 to 4084, or twice that for two waves added together. */
  next(lfo: Lfo): number {
    const { settings } = this;
    if (!settings || this.silent) return 0;
    const own = settings.feedback ? (this.last + this.lastButOne) >> (9 - settings.feedback) : 0;
    this.lastButOne = this.last;
    this.last = this.modulator.next(own, lfo);
    return settings.additive ? this.last + this.carrier.next(0, lfo) : this.carrier.next(this.last, lfo);
  }
}
