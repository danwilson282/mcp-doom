import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { leavesFromRoot } from '../../../test/helpers/bspWalk';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { type Level, loadLevel } from '../map/Level';
import { ANG45 } from '../math/angle';
import { playerStart } from '../../../test/helpers/spawnThings';
import { listMaps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { pointInSubsector, renderBspNode, type Viewer } from './bsp';
import { fnv1a } from './Framebuffer';

function visitOrder(level: Level, viewer: Viewer): number[] {
  const order: number[] = [];
  renderBspNode(level, viewer, (subsector) => order.push(subsector));
  return order;
}

describeIfWad('freedoom2.wad', 'renderBspNode on freedoom2.wad', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  it('on every map, from the start at 8 facings: your own subsector first, every visit a real leaf, none twice', () => {
    for (const map of listMaps(wad)) {
      const level = loadLevel(wad, map);
      const start = playerStart(level);
      const leaves = new Set(leavesFromRoot(level));
      const here = level.subsectors.indexOf(pointInSubsector(level, start.x, start.y));
      for (let turn = 0; turn < 8; turn++) {
        const order = visitOrder(level, { ...start, angle: (turn * ANG45) >>> 0 });
        expect([map, order[0]]).toEqual([map, here]);
        expect([map, new Set(order).size]).toEqual([map, order.length]);
        for (const s of order) expect(leaves.has(s)).toBe(true);
        // Culling does real work: a single view never needs the whole map.
        expect(order.length).toBeLessThan(level.subsectors.length);
      }
    }
  });

  it('MAP01 from the start: a stable visit order (any change to traversal or culling changes this hash)', () => {
    const level = loadLevel(wad, 'MAP01');
    const order = visitOrder(level, playerStart(level));
    expect(order.length).toBe(518); // of 698
    expect(fnv1a(new Uint8Array(Uint16Array.from(order).buffer))).toBe(1300579660);
  });
});
