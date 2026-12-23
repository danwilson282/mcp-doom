import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { type GenMidi, type Instrument, levelMusic, loadSong, type MusicAction, type OperatorSettings, parseGenMidi } from '../../../core/audio';
import { Wad } from '../../../core/wad/Wad';
import { Band, carrierLevel } from './band';
import { CHIP_RATE } from './operator';

const PLAIN: OperatorSettings = { tremolo: false, vibrato: false, holds: true, scaleRates: false, multiple: 1, attack: 15, decay: 0, sustain: 0, release: 12, wave: 0, scaleLevel: 0, level: 0 };
/** A plain sine, at the pitch the music says: like the WAD's instruments, 12 down to make up for the driver's 12 up. */
const sine = (more: Partial<Instrument> = {}, noteOffset = -12): Instrument => {
  const voice = { modulator: { ...PLAIN, level: 63 }, carrier: PLAIN, feedback: 0, additive: false, noteOffset };
  return { name: '', fixedNote: null, layered: false, tuning: 0, voices: [voice, voice], ...more };
};
const bankOf = (instrument: Instrument, drum = sine({ fixedNote: 57 })): GenMidi => ({ instruments: Array<Instrument>(128).fill(instrument), percussion: Array<Instrument>(47).fill(drum) });

function setup(bank = bankOf(sine())) {
  const band = new Band(bank);
  const play = (action: MusicAction, channel = 0): void => band.play({ time: 0, channel, ...action });
  const run = (seconds: number): number[] => Array.from({ length: Math.round(seconds * CHIP_RATE) }, () => band.next());
  return { band, play, run };
}
const on = (note: number, velocity = 127): MusicAction => ({ type: 'on', note, velocity });
const knob = (controller: number, value: number): MusicAction => ({ type: 'controller', controller, value });
const hertz = (samples: number[]): number => (samples.filter((v, i) => i && v >= 0 && samples[i - 1]! < 0).length * CHIP_RATE) / samples.length;
const loudest = (samples: number[]): number => samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);

describe('Band', () => {
  it('note 69 is 440 Hz: the driver plays an octave up, and the instruments an octave down', () => {
    const { play, run } = setup();
    play(on(69));
    expect(Math.abs(hertz(run(1)) - 440)).toBeLessThan(2);
  });

  it('a note too high for the chip is moved down by octaves', () => {
    const { play, run } = setup();
    play(on(127)); // 115 after the offset; 103 and then 91 fit under 96
    expect(Math.abs(hertz(run(1)) / (440 * 2 ** ((91 + 12 - 69) / 12)) - 1)).toBeLessThan(0.01);
  });

  it('bends what’s playing, by 2 semitones or as many as the song asks for', () => {
    const { play, run } = setup();
    play(on(69));
    play({ type: 'bend', value: 0 });
    expect(Math.abs(hertz(run(1)) - 392)).toBeLessThan(2); // G
    for (const [controller, value] of [[101, 0], [100, 0], [6, 12]] as const) play(knob(controller, value));
    expect(Math.abs(hertz(run(1)) - 220)).toBeLessThan(2); // an octave down
  });

  it('the second layer is a little out of tune with the first', () => {
    const { band, play, run } = setup(bankOf(sine({ layered: true, tuning: 0.05 })));
    play(on(69));
    expect(band.pool.notes.map((n) => n.layer)).toEqual([0, 1]);
    // Two sines nearly alike drift in and out of step: that's the fuller sound.
    const loudness = Array.from({ length: 100 }, () => loudest(run(0.01)));
    expect(Math.min(...loudness)).toBeLessThan(Math.max(...loudness) / 4);
  });

  it('how far to turn the carrier down, from the note’s volume and the channel’s (printed)', () => {
    const volumes = [127, 100, 64, 32, 8, 1];
    console.log(['note \\ channel' + volumes.map((v) => String(v).padStart(5)).join(''), ...volumes.map((n) => String(n).padEnd(14) + volumes.map((c) => String(carrierLevel(n, c)).padStart(5)).join(''))].join('\n'));
    expect([carrierLevel(127, 127), carrierLevel(0, 127)]).toEqual([0, 63]);
    expect(carrierLevel(64, 127)).toBe(carrierLevel(127, 64) + 0); // either way round
  });

  it('a channel’s volume changes the note that’s playing', () => {
    const { play, run } = setup();
    play(knob(7, 127));
    play(on(69));
    const before = loudest(run(0.05));
    play(knob(7, 40));
    expect(loudest(run(0.05))).toBeLessThan(before / 3);
  });

  it('drums play their own note, whatever the key; keys with no drum are silent', () => {
    const { band, play, run } = setup();
    play(on(34), 9);
    play(on(82), 9);
    expect(band.pool.notes).toEqual([]);
    play(on(36), 9);
    expect(Math.abs(hertz(run(1)) - 440)).toBeLessThan(2); // 57, and the octave up
  });

  it('never more than nine voices; and silence is at once', () => {
    const { band, play, run } = setup();
    for (let note = 40; note < 60; note++) play(on(note));
    expect(band.pool.notes).toHaveLength(9);
    run(0.01);
    band.silence();
    expect([band.pool.notes.length, loudest(run(0.1))]).toEqual([0, 0]);
  });

  it('a reset forgets the channels’ settings', () => {
    const { band, play, run } = setup();
    play({ type: 'bend', value: 0 });
    band.reset();
    play(on(69));
    expect(Math.abs(hertz(run(1)) - 440)).toBeLessThan(2);
  });
});

describeIfWad('freedoom2.wad', 'Freedoom’s band', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const bank = parseGenMidi(wad.getLump('GENMIDI'));

  it('its flute plays the A it’s asked for', () => {
    const { play, run } = setup(bank);
    play({ type: 'program', program: 73 });
    play(on(69));
    run(0.3);
    expect(Math.abs(hertz(run(1)) - 440)).toBeLessThan(8); // it has vibrato, and breath
  });

  it('real songs: audible, not so loud they distort, and how often the nine voices run out (printed)', () => {
    const rows = ['MAP01', 'MAP02', 'MAP15'].map((map) => {
      const { events } = loadSong(wad, levelMusic(map)!)!;
      const band = new Band(bank);
      let [peak, sum, next, starts, cut] = [0, 0, 0, 0, 0];
      const samples = Math.round(CHIP_RATE * 4);
      for (let i = 0; i < samples; i++) {
        for (; events[next] && events[next]!.time <= i / CHIP_RATE; next++) {
          const e = events[next]!;
          if (e.type === 'on') starts++;
          if (e.type === 'on' && band.pool.notes.length === 9) cut++;
          band.play(e);
        }
        const v = band.next() / 4084;
        peak = Math.max(peak, Math.abs(v));
        sum += v * v;
      }
      return { map, peak, average: Math.sqrt(sum / samples), starts, cut };
    });
    console.log(rows.map((r) => `${r.map}  peak ${r.peak.toFixed(2)}  average ${r.average.toFixed(2)}  ${r.starts} notes, ${r.cut} of them cut another off`).join('\n'));
    for (const r of rows) {
      expect(r.average).toBeGreaterThan(0.05);
      expect(r.peak).toBeLessThan(9);
    }
  });
});
