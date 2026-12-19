import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { loadLevel } from '../map/Level';
import { Framebuffer } from '../render/Framebuffer';
import { listMaps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { BACKGROUND, createAutomapView, drawAutomap, FDWALLCOLORS, WALLCOLORS, zoomOutFull } from './automap';

/** Lesson 13's "done when": every map in freedoom2.wad draws as an automap. */
describeIfWad('freedoom2.wad', 'drawAutomap on every freedoom2.wad map', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const maps = listMaps(wad);

  it('has the 32 maps of a Doom II–style IWAD', () => {
    expect(maps).toHaveLength(32);
  });

  it.each(maps)('%s draws walls and steps, zoomed in and zoomed right out', (name) => {
    const level = loadLevel(wad, name);
    const view = createAutomapView(level, 320, 200);
    const fb = new Framebuffer();
    const count = (color: number): number => fb.pixels.filter((p) => p === color).length;

    drawAutomap(fb, level, view);
    expect(count(BACKGROUND)).toBeLessThan(fb.pixels.length); // something is drawn at the start position

    zoomOutFull(view);
    drawAutomap(fb, level, view);
    expect(count(WALLCOLORS)).toBeGreaterThan(100);
    expect(count(FDWALLCOLORS)).toBeGreaterThan(0);
  });
});
