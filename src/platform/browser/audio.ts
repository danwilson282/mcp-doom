// Playing sounds through the browser. Our I_StartSound (i_sound.c). Core says
// which sound; this turns its bytes into something WebAudio can play.
//
// Every sound is as loud as the next, wherever it comes from, and any number
// can play at once: Lesson 54 changes both.
import type { DmxSound, SfxName } from '../../core/audio';

/** What we use of an AudioContext. */
export type AudioOutput = Pick<AudioContext, 'state' | 'resume' | 'destination' | 'createGain' | 'createBuffer' | 'createBufferSource'>;

/** Sounds are recorded near full volume: turned down, a few can overlap without distorting. */
const VOLUME = 0.4;

export class SoundPlayer {
  private ctx: AudioOutput | null = null;
  private out: GainNode | null = null;
  /** Finds a sound in the WAD. */
  private find: (sfx: SfxName) => DmxSound | null = () => null;
  /** The sounds played so far, decoded, or null for one that can't be. */
  private readonly buffers = new Map<SfxName, AudioBuffer | null>();

  /** `createContext` isn't called until `unlock`: a page that makes one too early gets a warning. */
  constructor(private readonly createContext: () => AudioOutput) {}

  /** The sounds of a new WAD. */
  load(find: (sfx: SfxName) => DmxSound | null): void {
    this.find = find;
    this.buffers.clear();
  }

  get state(): 'locked' | 'running' {
    return this.ctx?.state === 'running' ? 'running' : 'locked';
  }

  /** Call when the player presses a key or clicks: only then will a browser let a page make noise. */
  async unlock(): Promise<void> {
    if (this.state === 'running') return;
    if (!this.ctx) {
      this.ctx = this.createContext();
      this.out = this.ctx.createGain();
      this.out.gain.value = VOLUME;
      this.out.connect(this.ctx.destination);
    }
    await this.ctx.resume();
  }

  /**
   * Plays a sound now. Returns whether it did: not while locked (it's
   * dropped, or they'd all go off together at the first key press), nor if
   * there's no such sound.
   */
  play(sfx: SfxName): boolean {
    if (this.state === 'locked' || !this.ctx || !this.out) return false;
    let buffer = this.buffers.get(sfx);
    if (buffer === undefined) {
      buffer = this.decode(this.ctx, sfx);
      this.buffers.set(sfx, buffer);
    }
    if (!buffer) return false;
    const source = this.ctx.createBufferSource(); // plays once, then it's thrown away
    source.buffer = buffer;
    source.connect(this.out);
    source.start();
    return true;
  }

  /** Bytes (128 is silence) to WebAudio's −1 to 1. It resamples from the sound's rate to the speakers' by itself. */
  private decode(ctx: AudioOutput, sfx: SfxName): AudioBuffer | null {
    try {
      const sound = this.find(sfx);
      if (!sound || !sound.samples.length) return null;
      const buffer = ctx.createBuffer(1, sound.samples.length, sound.rate);
      buffer.getChannelData(0).set(Float32Array.from(sound.samples, (b) => (b - 128) / 128));
      return buffer;
    } catch (err) {
      console.warn(`sound ${sfx}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}
