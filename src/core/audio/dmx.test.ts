import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { BinaryWriter } from '../../../test/helpers/BinaryWriter';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { Wad } from '../wad/Wad';
import { decodeDmx, loadSound } from './dmx';
import { SFX_NAMES } from './sounds';

/** A sound lump: the header, 16 bytes of padding either side, and the samples. */
function dmxLump(samples: number[], { format = 3, rate = 11025, count = samples.length + 32 } = {}): Uint8Array<ArrayBuffer> {
  const w = new BinaryWriter();
  w.u16(format).u16(rate).u32(count);
  for (const b of [...Array<number>(16).fill(samples[0] ?? 128), ...samples, ...Array<number>(16).fill(samples.at(-1) ?? 128)]) w.u8(b);
  return new Uint8Array(w.toArrayBuffer());
}

describe('decodeDmx', () => {
  it('reads the rate and the samples, without the padding', () => {
    const sound = decodeDmx(dmxLump([0, 128, 255, 7], { rate: 22050 }));
    expect(sound.rate).toBe(22050);
    expect([...sound.samples]).toEqual([0, 128, 255, 7]);
  });

  it('is an error for another format, or a lump shorter than it says', () => {
    expect(() => decodeDmx(dmxLump([1, 2], { format: 0 }))).toThrow(/format 0/);
    expect(() => decodeDmx(dmxLump([1, 2], { count: 1000 }))).toThrow(/1000 samples/);
    expect(() => decodeDmx(dmxLump([], { count: 20 }))).toThrow(/20 samples/); // less than its own padding
  });
});

describe('loadSound', () => {
  it('finds the lump by the sound’s name: DS and then it, in capitals; null if the WAD has none', () => {
    const wad = Wad.fromBuffer(buildWad([{ name: 'DSPISTOL', data: dmxLump([1, 2, 3]) }]));
    expect([...loadSound(wad, 'pistol')!.samples]).toEqual([1, 2, 3]);
    expect(loadSound(wad, 'shotgn')).toBeNull();
  });
});

describeIfWad('freedoom2.wad', 'Freedoom’s sounds', (wadPath) => {
  it('it has every one we name, and they all decode', () => {
    const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
    const seconds = SFX_NAMES.map((sfx) => {
      const sound = loadSound(wad, sfx);
      return [sfx, sound ? sound.samples.length / sound.rate : 0] as const;
    });
    expect(seconds.filter(([, length]) => length < 0.05 || length > 15)).toEqual([]);
  });
});
