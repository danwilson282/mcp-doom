// One operator of the OPL2, the sound chip on a 1993 sound card: a wave with
// a pitch, a loudness and an envelope. The chip has 18, and all its music
// comes from them.
//
// The chip can't multiply, so it does everything in decibels. How loud a
// wave is at each moment is the height of the wave, plus the envelope, plus
// the volume, all as "how far below full": adding there is multiplying here.
// One table at the end turns the total back into a height.
import type { OperatorSettings } from '../../../core/audio';

/** Samples a second: the chip's own rate, its 14.3 MHz clock divided by 288. */
export const CHIP_RATE = 14_318_180 / 288;

/** Loudness is counted down from full, in steps of 3/16 dB. This is silence. */
const SILENCE = 511;
/** The same in the finer steps the wave tables use, 8 to one of those. */
const WAVE_SILENCE = 0x1000;

/** A quarter of a sine, as how far below full each point is, in 1/256ths of a halving. */
const LOG_SINE = Array.from({ length: 256 }, (_, i) => Math.round(-Math.log2(Math.sin(((i + 0.5) * Math.PI) / 512)) * 256));
/** And back again, for one halving. The rest are shifts. */
const EXP = Array.from({ length: 256 }, (_, i) => (Math.round((2 ** ((255 - i) / 256) - 1) * 1024) + 1024) << 1);

/** Twice the multiple. VANILLA QUIRK: 11, 13 and 14 aren't what they say. */
const MULTIPLES = [1, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 20, 24, 24, 30, 30];

/** How much quieter notes get as they go up, by the top 4 bits of `fnum`, for the steepest setting. */
const SCALE_LEVEL = [0, 32, 40, 45, 48, 51, 53, 55, 56, 58, 59, 60, 61, 62, 63, 64];
/** How far to shift that for each setting: 3, 1.5 and 6 dB an octave. (Setting 0 is none.) */
const SCALE_SHIFT = [0, 1, 2, 0];

/** The chip's two slow wobbles, shared by every operator that wants one. Call `tick` once a sample. */
export class Lfo {
  private samples = 0;
  /** How much quieter it is now, in 3/16 dB: up to about 1 dB and back, 3.7 times a second. */
  tremolo = 0;
  /** Where the pitch is in its wobble: 8 steps, 6 times a second. */
  vibrato = 0;

  tick(): void {
    this.samples++;
    if (this.samples % 64 === 0) {
      const at = (this.samples / 64) % 210;
      this.tremolo = (at < 105 ? at : 210 - at) >> 4;
    }
    this.vibrato = (this.samples >> 10) & 7;
  }
}

type Stage = 'attack' | 'decay' | 'sustain' | 'release';

/**
 * How much the envelope moves each sample at `rate`, 0 to 60: four times the
 * setting, plus a bit for high notes. It doubles every 4. Rate 0 never moves.
 */
function envelopeStep(setting: number, keyScale: number): number {
  if (setting === 0) return 0;
  const rate = Math.min(60, setting * 4 + keyScale);
  return (4 + (rate & 3)) * 2 ** ((rate >> 2) - 15);
}

export class Operator {
  private settings: OperatorSettings | null = null;
  private stage: Stage = 'release';
  /** The envelope: how far below full, in 3/16 dB. */
  private envelope = SILENCE;
  /** Where it is in its wave: 19 bits, the top 10 of which pick a point on it. */
  private phase = 0;
  private fnum = 0;
  private block = 0;
  /** Turned down by this, in ¾ dB. The settings' own, unless `setLevel` says otherwise. */
  private level = 0;
  // Worked out from the settings and the pitch, when they change:
  private keyScale = 0;
  private scaledLevel = 0;

  /**
   * The pitch, the way the chip has it: `fnum` (0 to 1023) is how far along
   * the wave each sample moves, and each `block` (0 to 7) doubles it, an
   * octave.
   */
  setPitch(fnum: number, block: number): void {
    this.fnum = fnum;
    this.block = block;
    this.scale();
  }

  /** How far it's turned down, 0 to 63, in steps of ¾ dB. */
  setLevel(level: number): void {
    this.level = level;
  }

  /** Starts a note, from the start of the wave. The envelope climbs from wherever it was. */
  keyOn(settings: OperatorSettings): void {
    this.settings = settings;
    this.level = settings.level;
    this.phase = 0;
    this.stage = 'attack';
    this.scale();
  }

  keyOff(): void {
    this.stage = 'release';
  }

  /** Whether it's faded to nothing after a key off. */
  get silent(): boolean {
    return this.stage === 'release' && this.envelope >= SILENCE;
  }

  /** How loud it is, before its level: 0 at full, 511 for silence. */
  get attenuation(): number {
    return this.envelope;
  }

  /** The next sample, −4084 to 4084. `push` moves the point on the wave it's read from, 1024 to a whole wave: that's FM. */
  next(push: number, lfo: Lfo): number {
    const { settings } = this;
    if (!settings || this.silent) return 0;
    this.moveEnvelope(settings);

    let fnum = this.fnum;
    if (settings.vibrato) fnum += vibratoOf(fnum, lfo.vibrato);
    const point = (this.phase >> 9) + push;
    this.phase = (this.phase + ((((fnum << this.block) >> 1) * MULTIPLES[settings.multiple]!) >> 1)) & 0x7ffff;

    const down = Math.min(SILENCE, Math.trunc(this.envelope) + this.level * 4 + this.scaledLevel + (settings.tremolo ? lfo.tremolo : 0));
    return waveAt(settings.wave, point & 1023, down * 8);
  }

  private scale(): void {
    const { settings, fnum, block } = this;
    const octave = (block << 1) | (fnum >> 9); // in halves
    this.keyScale = settings?.scaleRates ? octave : octave >> 2;
    const quieter = Math.max(0, SCALE_LEVEL[fnum >> 6]! * 4 - (8 - block) * 32);
    this.scaledLevel = settings?.scaleLevel ? quieter >> SCALE_SHIFT[settings.scaleLevel]! : 0;
  }

  /** One sample of the envelope: up quickly at first and then slower, down in a straight line (in decibels). */
  private moveEnvelope(settings: OperatorSettings): void {
    switch (this.stage) {
      case 'attack': {
        const step = envelopeStep(settings.attack, this.keyScale);
        this.envelope -= ((this.envelope + 1) * step) / 8;
        if (settings.attack === 15 || this.envelope <= 0) {
          this.envelope = 0;
          this.stage = 'decay';
        }
        break;
      }
      case 'decay': {
        // VANILLA QUIRK: the last step is not 45 dB but silence, or near it: 93.
        const sustain = (settings.sustain === 15 ? 31 : settings.sustain) * 16;
        this.envelope += envelopeStep(settings.decay, this.keyScale);
        if (this.envelope >= sustain) {
          this.envelope = sustain;
          this.stage = 'sustain';
        }
        break;
      }
      case 'sustain':
        if (settings.holds) break;
        this.fade(settings);
        break;
      case 'release':
        this.fade(settings);
    }
  }

  private fade(settings: OperatorSettings): void {
    this.envelope = Math.min(SILENCE, this.envelope + envelopeStep(settings.release, this.keyScale));
  }
}

/** How far vibrato moves `fnum` at this step: up, back, down, back, by up to 7 hundredths of a semitone. */
function vibratoOf(fnum: number, step: number): number {
  if ((step & 3) === 0) return 0;
  const most = (fnum >> 7) & 7;
  const move = (step & 1 ? most >> 1 : most) >> 1;
  return step & 4 ? -move : move;
}

/** How far below full a sine is at a point, whichever way up: one quarter, and its mirror image. */
function quarter(at: number): number {
  return LOG_SINE[(at & 256 ? ~at : at) & 255]!;
}

/**
 * The height of wave `shape` at `point` (0 to 1023), turned down by `down`.
 * The chip stores only a quarter of a sine, and gets everything else by
 * mirroring it, turning it over, or leaving bits out. The OPL2 has the first
 * four shapes, and its successor all eight; Freedoom's instruments use those.
 */
function waveAt(shape: number, point: number, down: number): number {
  const secondHalf = (point & 512) !== 0;
  let log: number;
  let negative = false;
  switch (shape) {
    case 0: // a sine
      log = quarter(point);
      negative = secondHalf;
      break;
    case 1: // its top half
      log = secondHalf ? WAVE_SILENCE : quarter(point);
      break;
    case 2: // its lower half turned over
      log = quarter(point);
      break;
    case 3: // only where that rises
      log = point & 256 ? WAVE_SILENCE : quarter(point);
      break;
    case 4: // a sine at double speed, then a rest
      log = secondHalf ? WAVE_SILENCE : quarter(point * 2);
      negative = (point & 256) !== 0;
      break;
    case 5: // the same, its lower half turned over
      log = secondHalf ? WAVE_SILENCE : quarter(point * 2);
      break;
    case 6: // a square
      log = 0;
      negative = secondHalf;
      break;
    default: // a spike that dies away, then its mirror image
      log = (secondHalf ? 1023 - point : point) * 8;
      negative = secondHalf;
  }
  const total = log + down;
  const height = total >= WAVE_SILENCE ? 0 : EXP[total & 255]! >> (total >> 8);
  return negative ? -height : height;
}
