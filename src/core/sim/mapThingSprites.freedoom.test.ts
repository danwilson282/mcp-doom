import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { loadLevel } from '../map/Level';
import { getSpriteFrame, initSprites } from '../render/sprites';
import { listMaps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { sprnames } from './info';
import { SPAWN_SPRITES, spawnStaticThings } from './mapThingSprites';

describeIfWad('freedoom2.wad', 'spawn sprites (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const sprites = initSprites(wad, sprnames);

  it("every thing type's spawn picture exists in the WAD", () => {
    const missing = [...SPAWN_SPRITES].filter(([, { sprite, frame }]) => {
      try {
        getSpriteFrame(sprites, sprite, frame);
        return false;
      } catch {
        return true;
      }
    });
    expect(missing).toEqual([]);
  });

  it('every map spawns without an unknown thing type; MAP01 has things in many sectors', () => {
    for (const map of listMaps(wad)) expect(() => spawnStaticThings(loadLevel(wad, map))).not.toThrow();
    const level = loadLevel(wad, 'MAP01');
    const lists = spawnStaticThings(level);
    const count = [...lists.values()].reduce((n, l) => n + l.length, 0);
    const starts = level.things.filter((t) => [1, 2, 3, 4, 11, 14].includes(t.type)).length;
    expect(count).toBe(level.things.length - starts);
    expect(lists.size).toBeGreaterThan(10);
  });
});
