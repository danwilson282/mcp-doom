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
import { rowMap } from '../../../../test/helpers/rowMap';
import { VerticalDoor } from './doors';
import { FASTDARK, FireFlicker, Glow, LightFlash, SLOWDARK, Strobe } from './lights';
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

describe('spawnSpecials: the sector lights', () => {
  /** One room per light special (lights 200, with dark 96 rooms between), plus a 9 that isn't a light. */
  const SPECIALS = [1, 2, 3, 4, 8, 9, 12, 13, 17];
  function lightWorld() {
    const rooms = SPECIALS.flatMap((special) => [
      { floor: 0, ceiling: 128, light: 96 },
      { floor: 0, ceiling: 128, light: 200, special },
    ]);
    const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', rowMap([...rooms, { floor: 0, ceiling: 128, light: 96 }])))), 'MAP01');
    return newWorld(level, sk_medium, new Random());
  }
  const describeThinker = (t: unknown): string => {
    if (t instanceof Strobe) return `strobe dark ${t.darktime} count ${t.count}`;
    if (t instanceof LightFlash) return `blink count ${t.count}`;
    if (t instanceof Glow) return 'glow';
    if (t instanceof FireFlicker) return 'flicker';
    return 'other';
  };

  it('starts a light thinker for 1, 2, 3, 4, 8, 12, 13 and 17, in sector order, rolling P_Random as it goes', () => {
    const world = lightWorld();
    spawnSpecials(world);
    const lit = [...world.thinkers].map((t) => {
      const sector = t instanceof Strobe || t instanceof LightFlash || t instanceof Glow || t instanceof FireFlicker ? t.sector : null;
      return `${sector ? world.level.sectors.indexOf(sector) : -1}: ${describeThinker(t)}`;
    });
    // P_Random: 8 for the blink, then 109, 220 and 222 for the three out-of-sync strobes.
    expect(lit).toEqual([
      '1: blink count 1', // (8 & 64) + 1
      `3: strobe dark ${FASTDARK} count 6`, // 2: (109 & 7) + 1
      `5: strobe dark ${SLOWDARK} count 5`, // 3: (220 & 7) + 1
      `7: strobe dark ${FASTDARK} count 7`, // 4: (222 & 7) + 1
      '9: glow',
      `13: strobe dark ${SLOWDARK} count 1`, // 12: in sync
      `15: strobe dark ${FASTDARK} count 1`, // 13: in sync
      '17: flicker',
    ]);
  });

  it('clears each light’s special, but keeps 4 (it hurts too) and anything that isn’t a light', () => {
    const world = lightWorld();
    spawnSpecials(world);
    const specials = SPECIALS.map((_, k) => world.level.sectors[2 * k + 1]!.special);
    expect(specials).toEqual([0, 0, 0, 4, 0, 9, 0, 0, 0]);
  });
});

describe('spawnSpecials: secrets and timed doors', () => {
  /** Two secrets (9), an open door that closes in 30 s (10), a shut one that opens in 5 min (14), and slime (5). */
  function sectorWorld() {
    const level = loadLevel(
      Wad.fromBuffer(
        buildWad(
          mapLumps(
            'MAP01',
            rowMap([
              { floor: 0, ceiling: 128, special: 9 },
              { floor: 0, ceiling: 128, special: 10 },
              { floor: 0, ceiling: 0, special: 14 },
              { floor: 0, ceiling: 128, special: 9 },
              { floor: 0, ceiling: 128, special: 5 },
            ]),
          ),
        ),
      ),
      'MAP01',
    );
    return newWorld(level, sk_medium, new Random());
  }

  it('counts the secrets (totalsecret) and leaves their specials for the player to find', () => {
    const world = sectorWorld();
    expect(world.totalsecret).toBe(0);
    spawnSpecials(world);
    expect(world.totalsecret).toBe(2);
    expect(world.level.sectors.map((s) => s.special)).toEqual([9, 0, 0, 9, 5]);
  });

  it('starts the timed doors on 10 and 14, and clears their specials', () => {
    const world = sectorWorld();
    spawnSpecials(world);
    const doors = [...world.thinkers].filter((t): t is VerticalDoor => t instanceof VerticalDoor);
    expect(doors.map((d) => [world.level.sectors.indexOf(d.sector), d.type, d.direction, d.topcountdown])).toEqual([
      [1, 'normal', 0, 1050],
      [2, 'raiseIn5Mins', 2, 10500],
    ]);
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
