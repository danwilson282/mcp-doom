import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { Wad } from './Wad';

describeIfWad('freedoom2.wad', 'Wad on freedoom2.wad', (wadPath) => {
  // Copy into a fresh ArrayBuffer: a Node Buffer may be a window on a pooled one.
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  it('reads the header and fetches PLAYPAL by name', () => {
    const { type, numlumps, infotableofs } = wad.header;
    const playpal = wad.getLump('playpal');

    console.log(
      [
        'freedoom2.wad',
        `  type          ${type}`,
        `  numlumps      ${numlumps}`,
        `  infotableofs  ${infotableofs} (0x${infotableofs.toString(16)})`,
        `  PLAYPAL       lump #${wad.findLumpIndex('PLAYPAL')}, ${playpal.byteLength} bytes`,
        `                = 14 palettes × 256 colours × 3 bytes (RGB)`,
      ].join('\n'),
    );

    expect(type).toBe('IWAD');
    expect(wad.lumps).toHaveLength(numlumps);
    expect(playpal.byteLength).toBe(14 * 256 * 3); // 10,752
  });

  it('can fetch every lump in the directory by its own name', () => {
    wad.lumps.forEach(({ name }, i) => {
      // Duplicates resolve to the last copy, which is never earlier than this one.
      const found = wad.findLumpIndex(name);
      expect(found).toBeGreaterThanOrEqual(i);
      expect(wad.lumps[found]!.name).toBe(name);
      expect(wad.getLump(name).byteLength).toBe(wad.lumps[found]!.size);
    });
  });
});
