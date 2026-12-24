// Playing sounds through the browser. Our i_sound.c. Core says which sound, how
// loud and from which side (`SoundChannels`); this turns its bytes into
// something WebAudio can play. Each sound goes through a chain of its own:
//
//   source (the samples) → gain (how loud) → panner (which side) → the lot, turned down → speakers
import { type DmxSound, MAX_VOLUME, NORM_SEP, type SfxName, type SoundOutput } from '../../core/audio';

/** What we use of an AudioContext. */
export type AudioOutput = Pick<AudioContext, 'state' | 'resume' | 'destination' | 'createGain' | 'createStereoPanner' | 'createBuffer' | 'createBufferSource'>;

/** Sounds are recorded near full volume: turned down, a few can overlap without distorting. */
const VOLUME = 0.4;

/** One channel's sound, while it plays. */
interface Voice {
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  readonly panner: StereoPannerNode;
}

export class SoundPlayer implements SoundOutput {
  private ctx: AudioOutput | null = null;
  private out: GainNode | null = null;
  /** Finds a sound in the WAD. */
  private find: (sfx: SfxName) => DmxSound | null = () => null;
  /** The sounds played so far, decoded, or null for one that can't be. */
  private readonly buffers = new Map<SfxName, AudioBuffer | null>();
  /** What each channel is playing. */
  private readonly voices = new Map<number, Voice>();

  /** `createContext` isn't called until `unlock`: a page that makes one too early gets a warning. `destination` is where the sound goes: the speakers, if you don't say. */
  constructor(
    private readonly createContext: () => AudioOutput,
    private readonly destination: (ctx: AudioOutput) => AudioNode = (ctx) => ctx.destination,
  ) {}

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
      this.out.connect(this.destination(this.ctx));
    }
    await this.ctx.resume();
  }

  /**
   * Plays a sound now, on a free channel. Returns whether it did: not while
   * locked (it's dropped, or they'd all go off together at the first key
   * press), nor if there's no such sound. Our `I_StartSound`.
   */
  start(channel: number, sfx: SfxName, volume: number, sep: number): boolean {
    if (this.state === 'locked' || !this.ctx || !this.out) return false;
    let buffer = this.buffers.get(sfx);
    if (buffer === undefined) {
      buffer = this.decode(this.ctx, sfx);
      this.buffers.set(sfx, buffer);
    }
    if (!buffer) return false;
    const source = this.ctx.createBufferSource(); // plays once, then it's thrown away
    source.buffer = buffer;
    const voice: Voice = { source, gain: this.ctx.createGain(), panner: this.ctx.createStereoPanner() };
    source.connect(voice.gain).connect(voice.panner).connect(this.out);
    // Stopping a sound ends it too, a moment later, when the channel may have another.
    source.onended = () => {
      if (this.voices.get(channel) === voice) this.voices.delete(channel);
    };
    this.voices.set(channel, voice);
    this.update(channel, volume, sep);
    source.start();
    return true;
  }

  /** Our `I_UpdateSoundParams`. */
  update(channel: number, volume: number, sep: number): void {
    const voice = this.voices.get(channel);
    if (!voice) return;
    voice.gain.gain.value = volume / MAX_VOLUME;
    voice.panner.pan.value = (sep - NORM_SEP) / NORM_SEP; // −1 is left, 1 right
  }

  /** Our `I_StopSound`. */
  stop(channel: number): void {
    this.voices.get(channel)?.source.stop();
    this.voices.delete(channel);
  }

  /** Our `I_SoundIsPlaying`. */
  isPlaying(channel: number): boolean {
    return this.voices.has(channel);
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
