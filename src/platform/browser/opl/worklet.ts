// What runs on the browser's audio thread: a separate little program, with
// no page and nothing of the game's. It's asked for 128 samples at a time,
// some 375 times a second, and can't be late. Everything it does is in
// BandPlayer; this only plugs that in.
import { BandPlayer, type Order } from './bandPlayer';

// The audio thread's globals, which TypeScript's browser types leave out.
declare const currentTime: number;
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor & { process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean }): void;

registerProcessor(
  'opl2',
  class extends AudioWorkletProcessor {
    private readonly player = new BandPlayer();

    constructor() {
      super();
      this.port.onmessage = ({ data }: MessageEvent<Order>) => this.player.tell(data);
    }

    process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
      const out = outputs[0]?.[0];
      if (out) this.player.fill(out, currentTime, sampleRate);
      return true; // there's more to come
    }
  },
);
