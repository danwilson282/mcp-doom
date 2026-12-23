import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { Wad } from '../wad/Wad';
import { type OperatorSettings, parseGenMidi } from './genmidi';

const SIZE = 8 + 175 * (36 + 32);
/** A bank of blank instruments, but for number `n`. */
function bank(n: number, bytes: number[], name: string): Uint8Array<ArrayBuffer> {
  const lump = new Uint8Array(SIZE);
  const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
  lump.set(ascii('#OPL_II#'));
  lump.set(bytes, 8 + n * 36);
  lump.set(ascii(name), 8 + 175 * 36 + n * 32);
  return lump;
}
// Flags (fixed pitch, two voices), tuning, drum note; then two voices.
const DRUM = [
  ...[5, 0, 192, 48],
  ...[0xb7, 0xf3, 0x54, 0x02, 0x40, 0x04, 0x07, 0x41, 0xf9, 0x07, 0x03, 0x80, 0x3f, 0, 0xf4, 0xff],
  ...[0, 0, 0, 0, 0, 0, 0x0c, 0, 0, 0, 0, 0, 0, 0, 12, 0],
];

describe('parseGenMidi', () => {
  it('reads an instrument, its bytes pulled apart into settings', () => {
    const { percussion, instruments } = parseGenMidi(bank(128 + 7, DRUM, 'Closed High-Hat'));
    expect([instruments.length, percussion.length]).toEqual([128, 47]);
    const hat = percussion[7]!;
    expect(hat).toMatchObject({ name: 'Closed High-Hat', fixedNote: 48, layered: true, tuning: 1 });
    expect(hat.voices[0]).toEqual({
      modulator: { tremolo: true, vibrato: false, holds: true, scaleRates: true, multiple: 7, attack: 15, decay: 3, sustain: 5, release: 4, wave: 2, scaleLevel: 1, level: 4 },
      carrier: { tremolo: false, vibrato: true, holds: false, scaleRates: false, multiple: 1, attack: 15, decay: 9, sustain: 0, release: 7, wave: 3, scaleLevel: 2, level: 63 },
      feedback: 3,
      additive: true,
      noteOffset: -12,
    });
    expect(hat.voices[1]).toMatchObject({ feedback: 6, additive: false, noteOffset: 12 });
  });

  it('is an error if it isn’t a bank, or is cut short', () => {
    expect(() => parseGenMidi(new Uint8Array(SIZE))).toThrow(/not a GENMIDI/);
    expect(() => parseGenMidi(bank(0, [], '').slice(0, 900))).toThrow(RangeError);
  });
});

describeIfWad('freedoom2.wad', 'Freedoom’s instruments', (wadPath) => {
  const { instruments, percussion } = parseGenMidi(Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer).getLump('GENMIDI'));

  it('the distortion guitar (printed)', () => {
    const guitar = instruments[30]!;
    const row = (what: string, o: OperatorSettings): string =>
      `${what.padEnd(12)} ×${String(o.multiple).padEnd(3)} wave ${o.wave}  level −${(o.level * 0.75).toFixed(2).padStart(5)} dB  attack ${o.attack}  decay ${o.decay}  sustain ${o.sustain}  release ${o.release}  ${o.holds ? 'holds' : 'fades'}`;
    console.log(
      [
        `30 "${guitar.name}"${guitar.layered ? ', two voices' : ''}, the second tuned by ${guitar.tuning.toFixed(2)} semitones`,
        ...guitar.voices.flatMap((v, i) => [`voice ${i + 1}: feedback ${v.feedback}, notes moved by ${v.noteOffset}`, row('  modulator', v.modulator), row('  carrier', v.carrier)]),
      ].join('\n'),
    );
    expect(guitar).toMatchObject({ name: 'Distortion Guitar', layered: true, fixedNote: null });
  });

  it('every drum plays one note, whatever it’s asked for', () => {
    expect(percussion.filter((i) => i.fixedNote === null).map((i) => i.name)).toEqual(['Null Instrument']); // a gap in the list
  });
});
