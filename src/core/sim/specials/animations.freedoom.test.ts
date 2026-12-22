import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { loadFlats } from '../../render/flats';
import { loadTextures } from '../../render/textures';
import { Wad } from '../../wad/Wad';
import { ANIMDEFS, initPicAnimation, initPicAnims } from './animations';

describeIfWad('freedoom2.wad', 'animated runs (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const textures = loadTextures(wad);
  const flats = loadFlats(wad);

  it('finds every run of a Doom II WAD, four pictures or fewer each', () => {
    const anims = initPicAnims(textures, flats);
    const rows = anims.map((a) => {
      const names = a.istexture ? textures.textures.map((t) => t.name) : flats.names;
      return `${a.istexture ? 'texture' : 'flat   '} ${String(a.basepic).padStart(3)}–${String(a.picnum).padEnd(3)} ${names[a.basepic]}..${names[a.picnum]}  starts on frame ${a.basepic % a.numpics}`;
    });
    console.log(`freedoom2.wad animated runs\n${rows.join('\n')}`);
    expect(anims).toHaveLength(ANIMDEFS.length);
    expect(anims.every((a) => a.numpics >= 2 && a.numpics <= 4)).toBe(true);
    const water = anims.find((a) => flats.names[a.basepic] === 'FWATER1')!;
    expect(flats.names.slice(water.basepic, water.picnum + 1)).toEqual(['FWATER1', 'FWATER2', 'FWATER3', 'FWATER4']);
  });

  it('initPicAnimation: the runs plus identity tables sized for every texture and flat', () => {
    const pics = initPicAnimation(textures, flats);
    expect(pics.anims).toEqual(initPicAnims(textures, flats));
    expect(pics.translation.texturetranslation).toHaveLength(textures.textures.length);
    expect(pics.translation.flattranslation).toHaveLength(flats.numflats);
    expect(pics.translation.flattranslation[141]).toBe(141);
  });
});

describeIfWad('freedoom1.wad', 'animated runs (freedoom1.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  it('skips the Doom II-only runs, without quitting', () => {
    const anims = initPicAnims(loadTextures(wad), loadFlats(wad));
    expect(anims.length).toBeGreaterThan(0);
    expect(anims.length).toBeLessThanOrEqual(ANIMDEFS.length);
  });
});
