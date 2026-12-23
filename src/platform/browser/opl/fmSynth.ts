// The page's end of the sound chip: passes the sequencer's orders to the
// audio thread, where the band plays them.
import type { GenMidi, MusicEvent } from '../../../core/audio';
import type { Synth } from '../sequencer';
import type { Order } from './bandPlayer';

/** Turned down, so that nine voices don't distort, and the sound effects stand out. */
const VOLUME = 0.12;

/** Puts the chip on `ctx`'s audio thread and connects it to `destination`. `workletUrl` is where worklet.ts is served. Fails if the browser can't. */
export async function connectFmSynth(ctx: AudioContext, destination: AudioNode, workletUrl: string): Promise<FmSynth> {
  await ctx.audioWorklet.addModule(workletUrl);
  const node = new AudioWorkletNode(ctx, 'opl2', { numberOfInputs: 0, outputChannelCount: [1] });
  const volume = ctx.createGain();
  volume.gain.value = VOLUME;
  node.connect(volume).connect(destination);
  return new FmSynth(node.port);
}

export class FmSynth implements Synth {
  constructor(private readonly port: { postMessage(message: Order): void }) {}

  /** The instruments of a new WAD. */
  load(bank: GenMidi): void {
    this.port.postMessage({ type: 'bank', bank });
  }

  play(event: MusicEvent, when: number): void {
    this.port.postMessage({ type: 'play', event, when });
  }

  silence(): void {
    this.port.postMessage({ type: 'silence' });
  }

  reset(): void {
    this.port.postMessage({ type: 'reset' });
  }
}
