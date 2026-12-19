import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { loadLevel } from '../map/Level';
import { ANG45 } from '../math/angle';
import { spawnPlayer, VIEWHEIGHT } from '../sim/player';
import { listMaps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { pointInSubsector } from './bsp';
import { Framebuffer } from './Framebuffer';
import { Renderer } from './Renderer';
import { setupFrame } from './view';

describeIfWad('freedoom2.wad', 'Renderer occlusion on freedoom2.wad', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const renderer = new Renderer();

  it('MAP01 start: the screen fills after 56 of 698 subsectors, every column claimed once', () => {
    // Lesson 19, without occlusion: 518 subsectors, 1716 segs, 6013 columns.
    // Lesson 20: 94 subsectors, 366 segs, 34 walls, 96 passes. Now a closed
    // door in view is solid and hides what's behind it (38 subsectors fewer),
    // and the openings draw 501 columns of uppers and 138 of lowers.
    const level = loadLevel(wad, 'MAP01');
    const start = spawnPlayer(level);
    const view = setupFrame(start, pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT);
    const stats = renderer.renderFrame(level, view, new Framebuffer());
    expect(stats).toEqual({ subsectors: 56, segs: 205, walls: 25, passes: 61, columns: 320, uppers: 501, lowers: 138, full: true });
  });

  it('on every map, from the start at 8 facings: the screen fills, with no column painted twice', () => {
    for (const map of listMaps(wad)) {
      const level = loadLevel(wad, map);
      const start = spawnPlayer(level);
      const viewz = pointInSubsector(level, start.x, start.y).sector.floorheight + VIEWHEIGHT;
      for (let turn = 0; turn < 8; turn++) {
        const view = setupFrame({ ...start, angle: (turn * ANG45) >>> 0 }, viewz);
        const { columns, full } = renderer.renderFrame(level, view, new Framebuffer());
        // Inside a closed map there's always a solid wall in every direction.
        expect([map, turn, columns, full]).toEqual([map, turn, 320, true]);
      }
    }
  });
});
