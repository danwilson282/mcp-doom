import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps } from '../../../../test/helpers/mapBuilder';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { Game } from '../../game/Game';
import { emptyTicCmd } from '../../game/ticcmd';
import { sk_medium } from '../../game/skill';
import { type Level, loadLevel } from '../../map/Level';
import { FRACUNIT } from '../../math/fixed';
import { Random } from '../../math/random';
import { newPicTranslation } from '../../render/translation';
import { Wad } from '../../wad/Wad';
import { newWorld } from '../spawn';
import { spawnSpecials, updateSpecials } from './specials';
import type { Anim } from './animations';

/** The door map with its west wall a scrolling wall (special 48). */
const scrollingLevel = (): Level =>
  loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap({ [DOOR_LINE.westWall]: { special: 48 } })))), 'MAP01');

describe('spawnSpecials', () => {
  it('lists the scrolling lines (special 48), and only them', () => {
    const world = newWorld(scrollingLevel(), sk_medium, new Random());
    expect(world.linespeciallist).toEqual([]);
    spawnSpecials(world);
    expect(world.linespeciallist).toEqual([world.level.lines[DOOR_LINE.westWall]]);
  });
});

describe('updateSpecials', () => {
  it('slides a scrolling line’s front side one unit a tic, its back side never', () => {
    const world = newWorld(scrollingLevel(), sk_medium, new Random());
    spawnSpecials(world);
    const line = world.level.lines[DOOR_LINE.westWall]!;
    const front = world.level.sides[line.sidenum[0]]!;
    const offsets = [front.textureoffset];
    for (let tic = 0; tic < 3; tic++) {
      updateSpecials(world);
      offsets.push(front.textureoffset);
    }
    expect(offsets).toEqual([0, 1, 2, 3].map((n) => n * FRACUNIT));
    // Every other side of the map stays put.
    const others = world.level.sides.filter((s) => s !== front);
    expect(others.every((s) => s.textureoffset === 0)).toBe(true);
  });

  it('animates the pictures from this tic’s leveltime', () => {
    const world = newWorld(scrollingLevel(), sk_medium, new Random());
    const anims: Anim[] = [{ istexture: false, picnum: 3, basepic: 2, numpics: 2, speed: 8 }];
    const translation = newPicTranslation(1, 4);
    world.leveltime = 8;
    updateSpecials(world, { anims, translation });
    // Flat 2 draws as 2 + (8 / 8 + 2) % 2 = 3, flat 3 as 2 + (1 + 3) % 2 = 2.
    expect([...translation.flattranslation]).toEqual([0, 1, 3, 2]);
    world.leveltime = 16;
    updateSpecials(world, { anims, translation });
    expect([...translation.flattranslation]).toEqual([0, 1, 2, 3]);
  });
});

describe('Game and the specials', () => {
  it('finds the scrolling lines at level start and runs the specials every tic, before leveltime counts', () => {
    const game = new Game();
    const anims: Anim[] = [{ istexture: true, picnum: 1, basepic: 0, numpics: 2, speed: 8 }];
    const translation = newPicTranslation(2, 0);
    game.pics = { anims, translation };
    game.loadLevel(scrollingLevel());
    const front = game.level!.sides[game.level!.lines[DOOR_LINE.westWall]!.sidenum[0]]!;
    const seen: string[] = [];
    for (let tic = 0; tic < 9; tic++) {
      game.tick(emptyTicCmd());
      seen.push(`${front.textureoffset / FRACUNIT}:${translation.texturetranslation[0]}`);
    }
    // Tic 0 runs with leveltime 0: offset 1, frame 0. Tic 8 has leveltime 8: frame 1.
    expect(seen).toEqual(['1:0', '2:0', '3:0', '4:0', '5:0', '6:0', '7:0', '8:0', '9:1']);
  });
});
