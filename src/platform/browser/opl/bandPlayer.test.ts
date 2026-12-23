import { describe, expect, it } from '@jest/globals';
import type { GenMidi, Instrument, MusicAction, MusicEvent, OperatorSettings } from '../../../core/audio';
import { BandPlayer } from './bandPlayer';

const PLAIN: OperatorSettings = { tremolo: false, vibrato: false, holds: true, scaleRates: false, multiple: 1, attack: 15, decay: 0, sustain: 0, release: 15, wave: 0, scaleLevel: 0, level: 0 };
const voice = { modulator: { ...PLAIN, level: 63 }, carrier: PLAIN, feedback: 0, additive: false, noteOffset: -12 };
const SINE: Instrument = { name: '', fixedNote: null, layered: false, tuning: 0, voices: [voice, voice] };
const bank: GenMidi = { instruments: Array<Instrument>(128).fill(SINE), percussion: [] };

const RATE = 48000;
const BLOCK = 128;
/** Fills `seconds` of sound from `time`, a block at a time as the browser asks for it. */
function listen(player: BandPlayer, time: number, seconds: number): number[] {
  const all: number[] = [];
  for (let done = 0; done < seconds * RATE; done += BLOCK) {
    const block = new Float32Array(BLOCK);
    player.fill(block, time + done / RATE, RATE);
    all.push(...block);
  }
  return all;
}
const event = (action: MusicAction): MusicEvent => ({ time: 0, channel: 0, ...action });
const on = (note: number): MusicEvent => event({ type: 'on', note, velocity: 127 });

describe('BandPlayer', () => {
  it('is silent until it’s given instruments', () => {
    const player = new BandPlayer();
    player.tell({ type: 'play', event: on(69), when: 0 });
    expect(listen(player, 0, 0.1).every((v) => v === 0)).toBe(true);
  });

  it('starts each note on the very sample it’s due, wherever that is in a block', () => {
    const player = new BandPlayer();
    player.tell({ type: 'bank', bank });
    player.tell({ type: 'play', event: on(69), when: 10 + 1000 / RATE });
    const first = listen(player, 10, 0.1).findIndex((v) => v !== 0);
    expect(first).toBeGreaterThanOrEqual(1000);
    expect(first).toBeLessThanOrEqual(1002);
  });

  it('plays at the speakers’ rate, not the chip’s, so it’s in tune', () => {
    const player = new BandPlayer();
    player.tell({ type: 'bank', bank });
    player.tell({ type: 'play', event: on(69), when: 0 });
    const samples = listen(player, 0, 1);
    const waves = samples.filter((v, i) => i && v >= 0 && samples[i - 1]! < 0).length;
    expect(Math.abs(waves - 440)).toBeLessThan(3);
  });

  it('silence forgets the notes to come as well', () => {
    const player = new BandPlayer();
    player.tell({ type: 'bank', bank });
    player.tell({ type: 'play', event: on(69), when: 0 });
    player.tell({ type: 'play', event: on(72), when: 1 });
    listen(player, 0, 0.1);
    player.tell({ type: 'silence' });
    expect(listen(player, 0.1, 1.5).every((v) => v === 0)).toBe(true);
  });
});
