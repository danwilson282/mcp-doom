import { describe, expect, it } from '@jest/globals';
import { parseMus } from './mus';

/** A MUS lump: a header naming two instruments, a gap, and then `score`. */
function musLump(...score: number[]): Uint8Array<ArrayBuffer> {
  const start = 24;
  const header = [0x4d, 0x55, 0x53, 0x1a, score.length, 0, start, 0, 3, 0, 0, 0, 2, 0, 0, 0, 30, 0, 35, 0];
  return Uint8Array.from([...header, 0xff, 0xff, 0xff, 0xff, ...score]);
}
const LAST = 0x80;
const END = 0x60;
const event = (type: number, channel: number): number => (type << 4) | channel;

describe('parseMus', () => {
  it('plays and releases notes, with a wait after the last event of each moment', () => {
    const song = parseMus(
      musLump(
        event(1, 0), 60 | 0x80, 100, // the top bit: a volume follows
        LAST | event(1, 1), 64, 70, // half a second at 140 a second
        LAST | event(0, 0), 60, 14,
        event(0, 1), 64,
        END,
      ),
    );
    expect(song).toEqual({
      events: [
        { time: 0, channel: 0, type: 'on', note: 60, velocity: 100 },
        { time: 0, channel: 1, type: 'on', note: 64, velocity: 127 }, // none given yet: full
        { time: 0.5, channel: 0, type: 'off', note: 60 },
        { time: 0.6, channel: 1, type: 'off', note: 64 },
      ],
      length: 0.6,
    });
  });

  it('a note with no volume has its channel’s last one', () => {
    const { events } = parseMus(musLump(event(1, 0), 60 | 0x80, 50, event(1, 1), 60 | 0x80, 90, event(1, 0), 62, END));
    expect(events.map((e) => (e.type === 'on' ? e.velocity : null))).toEqual([50, 90, 50]);
  });

  it('a long wait takes more bytes, 7 bits in each, the big end first', () => {
    // 0x81 0x0c: 1 × 128 + 12 = 140, one second.
    const { length } = parseMus(musLump(LAST | event(5, 0), 0x81, 0x0c, LAST | event(5, 0), 0x81, 0x80, 0x00, END));
    expect(length).toBeCloseTo(1 + 16384 / 140);
  });

  it('the instrument, bends, controllers and system events become their MIDI equivalents', () => {
    const { events } = parseMus(
      musLump(
        event(4, 2), 0, 30, // controller 0: the instrument
        event(4, 2), 3, 100, // volume
        event(4, 2), 4, 64, // pan
        event(4, 2), 8, 127, // sustain
        event(2, 2), 128, // bend: the middle
        event(2, 2), 0,
        event(3, 2), 11, // all notes off
        event(3, 2), 14, // reset
        event(7, 2), 99, // unused, but it has a byte
        END,
      ),
    );
    expect(events.map(({ time: _time, channel: _channel, ...rest }) => rest)).toEqual([
      { type: 'program', program: 30 },
      { type: 'controller', controller: 7, value: 100 },
      { type: 'controller', controller: 10, value: 64 },
      { type: 'controller', controller: 64, value: 127 },
      { type: 'bend', value: 8192 },
      { type: 'bend', value: 0 },
      { type: 'controller', controller: 123, value: 0 },
      { type: 'controller', controller: 121, value: 0 },
    ]);
  });

  it('percussion is channel 15 here and 9 in MIDI; the channels from 9 make room', () => {
    const { events } = parseMus(musLump(event(0, 8), 1, event(0, 9), 1, event(0, 14), 1, event(0, 15), 1, END));
    expect(events.map((e) => e.channel)).toEqual([8, 10, 15, 9]);
  });

  it('is an error if it isn’t MUS, or stops before its end', () => {
    expect(() => parseMus(Uint8Array.of(1, 2, 3, 4))).toThrow(/not a MUS/);
    expect(() => parseMus(musLump(event(0, 0), 60))).toThrow(RangeError);
  });
});
