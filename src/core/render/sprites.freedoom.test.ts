import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { NUMSPRITES, sprnames } from '../sim/info';
import { Wad } from '../wad/Wad';
import { initSprites } from './sprites';

describeIfWad('freedoom2.wad', 'sprites (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const sprites = initSprites(wad, sprnames);
  const def = (name: string) => sprites.defs[sprnames.indexOf(name)]!;

  it('indexes all 1350 sprite lumps without an error; every one of the 138 sprites has frames', () => {
    expect(sprites.numspritelumps).toBe(1350);
    expect(sprites.defs).toHaveLength(NUMSPRITES);
    expect(sprites.defs.filter((d) => d.frames.length === 0).map((d) => d.name)).toEqual([]);
  });

  it('a monster: the imp walks in frames A–D, attacks in E–G, is hurt in H, all from 8 sides; then dies facing you', () => {
    const troo = def('TROO');
    expect(troo.frames).toHaveLength(21); // A..U
    expect(troo.frames.slice(0, 8).every((f) => f.rotate)).toBe(true);
    expect(troo.frames.slice(8).every((f) => !f.rotate)).toBe(true); // I..U: death and gibs
    const a = troo.frames[0]!;
    expect(a.lump.map((l) => sprites.lumpName(l))).toEqual([
      'TROOA1',
      'TROOA2A8',
      'TROOA3A7',
      'TROOA4A6',
      'TROOA5',
      'TROOA4A6',
      'TROOA3A7',
      'TROOA2A8',
    ]);
    expect(a.flip).toEqual([false, false, false, false, false, true, true, true]);
  });

  it('a decoration: the barrel has two frames, the same from every side', () => {
    const bar1 = def('BAR1');
    expect(bar1.frames.map((f) => [f.rotate, sprites.lumpName(f.lump[0]!)])).toEqual([
      [false, 'BAR1A0'],
      [false, 'BAR1B0'],
    ]);
  });

  it('every rotating frame in the WAD has 8 decodable pictures', () => {
    let rotating = 0;
    for (const { frames } of sprites.defs) {
      for (const f of frames.filter((fr) => fr.rotate)) {
        rotating++;
        for (const l of f.lump) expect(sprites.patch(l).width).toBeGreaterThan(0);
      }
    }
    expect(rotating).toBe(147); // the rest are rotation 0: items, decorations, deaths, effects
  });

  it('PIST and PLYC are sprite lumps no thing uses: not in sprnames, so not indexed', () => {
    const prefixes = new Set(Array.from({ length: sprites.numspritelumps }, (_, l) => sprites.lumpName(l).slice(0, 4)));
    expect([...prefixes].filter((p) => !sprnames.includes(p)).sort()).toEqual(['PIST', 'PLYC']);
  });
});

describeIfWad('freedoom1.wad', 'sprites (freedoom1.wad)', (wadPath) => {
  const sprites = initSprites(Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer), sprnames);

  it('the Doom 1 IWAD has no Doom 2 monsters: those 27 sprites have no frames, and that is not an error', () => {
    const empty = sprites.defs.filter((d) => d.frames.length === 0).map((d) => d.name);
    expect(empty).toHaveLength(27);
    expect(empty).toEqual(expect.arrayContaining(['VILE', 'FATT', 'SSWV', 'KEEN', 'BBRN', 'MEGA']));
    expect(sprites.defs[sprnames.indexOf('TROO')]!.frames).toHaveLength(21);
  });
});
