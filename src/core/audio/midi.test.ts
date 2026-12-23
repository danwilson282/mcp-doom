import { describe, expect, it } from '@jest/globals';
import { parseMidi } from './midi';

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const u16 = (n: number): number[] => [n >> 8, n & 255];
const u32 = (n: number): number[] => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];

/** A MIDI file with `division` ticks to a beat. Each track is its bytes, without the end-of-track event. */
function midiFile(division: number, ...tracks: number[][]): Uint8Array<ArrayBuffer> {
  const chunks = tracks.map((t) => [...t, 0, 0xff, 0x2f, 0]).flatMap((t) => [...ascii('MTrk'), ...u32(t.length), ...t]);
  return Uint8Array.from([...ascii('MThd'), ...u32(6), ...u16(1), ...u16(tracks.length), ...u16(division), ...chunks]);
}
/** "From now on a beat is this many microseconds." */
const tempo = (us: number): number[] => [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255];

describe('parseMidi', () => {
  it('reads notes, at 120 beats a minute unless told otherwise', () => {
    const song = parseMidi(midiFile(96, [0, 0x90, 60, 100, 96, 0x80, 60, 0]));
    expect(song).toEqual({
      events: [
        { time: 0, channel: 0, type: 'on', note: 60, velocity: 100 },
        { time: 0.5, channel: 0, type: 'off', note: 60 },
      ],
      length: 0.5,
    });
  });

  it('running status: an event like the last leaves its first byte out; and a note at volume 0 is let go', () => {
    const { events } = parseMidi(midiFile(96, [0, 0x93, 60, 100, 0, 64, 90, 48, 60, 0]));
    expect(events).toEqual([
      { time: 0, channel: 3, type: 'on', note: 60, velocity: 100 },
      { time: 0, channel: 3, type: 'on', note: 64, velocity: 90 },
      { time: 0.25, channel: 3, type: 'off', note: 60 },
    ]);
  });

  it('the other events: instrument, controllers, bends; pressure, system and text are skipped', () => {
    const { events } = parseMidi(
      midiFile(96, [
        ...[0, 0xc1, 30, 0, 0xb1, 7, 100, 0, 0xe1, 0x00, 0x40, 0, 0xe1, 0x7f, 0x7f],
        ...[0, 0xa1, 60, 9, 0, 0xd1, 9], // pressure, on a key and a channel
        ...[0, 0xf0, 2, 1, 0xf7, 0, 0xff, 0x01, 2, 65, 66],
        ...[0, 0x91, 60, 1],
      ]),
    );
    expect(events.map(({ time: _time, channel: _channel, ...rest }) => rest)).toEqual([
      { type: 'program', program: 30 },
      { type: 'controller', controller: 7, value: 100 },
      { type: 'bend', value: 8192 },
      { type: 'bend', value: 16383 },
      { type: 'on', note: 60, velocity: 1 },
    ]);
  });

  it('tracks play together, and a tempo on one of them changes them all, from then on', () => {
    const { events, length } = parseMidi(
      midiFile(
        100,
        [0, ...tempo(1_000_000), 100, ...tempo(250_000)], // a second a beat, then a quarter
        [50, 0x90, 60, 1, 100, 0x90, 61, 1], // beats ½ and 1½
        [100, 0x91, 62, 1, 0x81, 0x48, 0x91, 63, 1], // beats 1 and 3 (0x81 0x48 is 200)
      ),
    );
    expect(events.map((e) => [e.time, e.type === 'on' && e.note])).toEqual([[0.5, 60], [1, 62], [1.125, 61], [1.5, 63]]);
    expect(length).toBe(1.5);
  });

  it('is an error if it isn’t MIDI, or counts in film frames', () => {
    expect(() => parseMidi(Uint8Array.of(1, 2, 3, 4))).toThrow(/not a MIDI/);
    expect(() => parseMidi(midiFile(0xe728, []))).toThrow(/frames/);
  });
});
