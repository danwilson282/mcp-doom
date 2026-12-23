import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { type OperatorSettings, parseGenMidi, type VoiceSettings } from '../../../core/audio';
import { Wad } from '../../../core/wad/Wad';
import { FmVoice } from './fmVoice';
import { CHIP_RATE, Lfo } from './operator';

const PLAIN: OperatorSettings = { tremolo: false, vibrato: false, holds: true, scaleRates: false, multiple: 1, attack: 15, decay: 0, sustain: 0, release: 8, wave: 0, scaleLevel: 0, level: 0 };
/** Two sines, the modulator turned down by `level` steps of ¾ dB. */
const pair = (level: number, more: Partial<VoiceSettings> = {}): VoiceSettings => ({
  modulator: { ...PLAIN, level },
  carrier: PLAIN,
  feedback: 0,
  additive: false,
  noteOffset: 0,
  ...more,
});

const lfo = new Lfo();
const run = (voice: FmVoice, seconds: number): number[] => Array.from({ length: Math.round(seconds * CHIP_RATE) }, () => voice.next(lfo));
function play(settings: VoiceSettings, hertz = 440, seconds = 0.5): number[] {
  const voice = new FmVoice();
  voice.start(settings, hertz);
  return run(voice, seconds);
}
/** How much of `hertz` there is in the sound: the height of that sine in it. */
function amount(samples: number[], hertz: number): number {
  let [re, im] = [0, 0];
  samples.forEach((v, i) => {
    const angle = (2 * Math.PI * hertz * i) / CHIP_RATE;
    re += v * Math.cos(angle);
    im += v * Math.sin(angle);
  });
  return (2 * Math.hypot(re, im)) / samples.length;
}
/** The first `n` overtones as percentages of a full-height sine, the note itself first. */
const overtones = (samples: number[], hertz = 440, n = 8): number[] => Array.from({ length: n }, (_, i) => Math.round((amount(samples, hertz * (i + 1)) / 4084) * 100));

describe('FmVoice', () => {
  it('the more the modulator pushes, the more overtones there are (printed)', () => {
    const levels = [63, 32, 24, 16, 8, 0];
    const rows = levels.map((level) => overtones(play(pair(level))));
    console.log(['modulator   ' + Array.from({ length: 8 }, (_, i) => `×${i + 1}`.padStart(5)).join(''), ...rows.map((r, i) => `−${(levels[i]! * 0.75).toFixed(0).padStart(2)} dB      ${r.map((v) => `${v}%`.padStart(5)).join('')}`)].join('\n'));
    expect(rows[0]!.slice(1).every((v) => v <= 5)).toBe(true); // pushed by next to nothing: nearly a pure tone
    expect(rows[0]![0]).toBeGreaterThan(97);
    const highest = rows.map((r) => r.findLastIndex((v) => v >= 3) + 1);
    expect(highest).toEqual([2, 4, 6, 8, 8, 8]);
    // As the theory has it: at −24 dB the push is a quarter of a wave each way, 1.57 radians, and J₀ − J₂ of that is 0.22.
    expect(Math.abs(rows[1]![0]! - 22)).toBeLessThan(3);
  });

  it('a pitch in hertz, high or low', () => {
    for (const hertz of [27.5, 261.63, 440, 4186]) {
      const samples = play(pair(63), hertz, 4);
      const waves = samples.filter((v, i) => i && v >= 0 && samples[i - 1]! < 0).length;
      expect(Math.abs(waves / 4 / hertz - 1)).toBeLessThan(0.01);
    }
  });

  it('feedback: a modulator that pushes itself grows overtones of its own', () => {
    // Added together, with the carrier turned right down, so it's the modulator we hear.
    const settings = pair(0, { additive: true, carrier: { ...PLAIN, level: 63 } });
    const [without, with4] = [0, 4].map((feedback) => overtones(play({ ...settings, feedback })));
    expect(without!.slice(1).every((v) => v <= 1)).toBe(true);
    expect(with4!.slice(1, 5).every((v, i) => v > 4 && v < with4![i]!)).toBe(true); // each fainter than the last
  });

  it('or no pushing: the two are just added', () => {
    const settings = pair(8, { additive: true });
    const found = overtones(play({ ...settings, modulator: { ...settings.modulator, multiple: 3 } }));
    expect(found[0]).toBeGreaterThan(97);
    expect(found[2]).toBeCloseTo(50, -1);
    expect(found[1]! + found[3]!).toBeLessThan(3);
  });

  it('its loudness and pitch can change as it plays', () => {
    const voice = new FmVoice();
    voice.start(pair(63), 440);
    run(voice, 0.1);
    voice.setLevel(8);
    voice.setHertz(660);
    expect(amount(run(voice, 0.5), 660) / 4084).toBeCloseTo(0.5, 1);
  });

  it('is silent before it starts, and once released and faded', () => {
    const voice = new FmVoice();
    expect([voice.silent, voice.next(lfo)]).toEqual([true, 0]);
    voice.start(pair(20), 440);
    run(voice, 0.1);
    expect(voice.silent).toBe(false);
    voice.release();
    run(voice, 3);
    expect(voice.silent).toBe(true);
  });
});

describeIfWad('freedoom2.wad', 'Freedoom’s instruments, played', (wadPath) => {
  const { instruments } = parseGenMidi(Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer).getLump('GENMIDI'));

  /** The loudest of each fifth of a second: 3 held, then 2 let go. */
  function shape(n: number): number[] {
    const voice = new FmVoice();
    voice.start(instruments[n]!.voices[0], 440);
    const loudness = (): number => Math.round((run(voice, 0.2).reduce((max, v) => Math.max(max, Math.abs(v)), 0) / 4084) * 100);
    const held = [loudness(), loudness(), loudness()];
    voice.release();
    return [...held, loudness(), loudness()];
  }

  it('a piano dies away while it’s held, an organ holds, and both stop when let go (printed)', () => {
    const [piano, organ] = [shape(0), shape(19)];
    console.log([['piano', piano], ['organ', organ]].map(([name, s]) => `${name}: ${(s as number[]).map((v) => `${v}%`.padStart(5)).join('')}`).join('\n'));
    expect(piano[2]).toBeLessThan(piano[0]! * 0.9);
    expect(organ[2]).toBeGreaterThan(organ[1]! * 0.9);
    for (const s of [piano, organ]) expect(s[4]).toBeLessThan(s[2]! / 2);
  });
});
