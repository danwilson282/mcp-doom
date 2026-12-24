import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import type { MapSpec } from '../../../test/helpers/mapBuilder';
import { specLevels } from '../../../test/helpers/specLevels';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { emptyTicCmd, Game, sk_hard, sk_medium } from '../../core/game';
import { FRACUNIT } from '../../core/math';
import { MF_SHADOW, Mobj } from '../../core/sim';
import { HeadlessGame } from '../HeadlessGame';
import { loadoutFor } from '../loadout';
import { inView, monstersInView, thingsInView, type VisibleThing } from './things';

const IMP = 3001;
const TORCH = 46;
const BONUS = 2014;

interface Scene {
  /** The player is at (64, 64), facing this way: 0 is east, 90 north. */
  angle?: number;
  things?: { x: number; y: number; type: number }[];
  light?: number;
  /** The east room's floor. */
  floor?: number;
}

function scene({ angle = 0, things = [], light = 160, floor = 0 }: Scene): Game {
  const spec: MapSpec = {
    ...TWO_ROOM_MAP,
    sectors: [
      { floor: 0, ceiling: 512, light },
      { floor, ceiling: 512, light },
    ],
    things: [{ x: 64, y: 64, angle, type: 1 }, ...things.map((t) => ({ ...t, angle: 0, options: 7 }))],
  };
  const game = new Game();
  game.levels = specLevels({ MAP01: spec });
  game.initNew(sk_medium, 'MAP01');
  return game;
}
const types = (game: Game): string[] => thingsInView(game).map(({ type }) => type);

describe('thingsInView: where', () => {
  it('distance, side (left is positive) and height, nearest first', () => {
    const game = scene({ things: [{ x: 164, y: 64, type: IMP }, { x: 124, y: 109, type: BONUS }, { x: 120, y: 28, type: BONUS }], floor: 24 });
    const seen = thingsInView(game);
    expect(seen.map(({ type, distance, bearing, up }) => [type, Math.round(distance), Math.round(bearing), up])).toEqual([
      ['MT_MISC2', 67, -33, 0],
      ['MT_MISC2', 75, 37, 0],
      ['MT_TROOP', 100, 0, 24],
    ]);
  });

  it('not what’s behind you, or off to the side', () => {
    expect(types(scene({ angle: 180, things: [{ x: 164, y: 64, type: IMP }] }))).toEqual([]);
    expect(types(scene({ angle: 90, things: [{ x: 164, y: 64, type: IMP }] }))).toEqual([]);
  });

  it('not what’s above or below the screen', () => {
    // On the floor 40 ahead: you'd have to look down.
    expect(types(scene({ things: [{ x: 104, y: 64, type: BONUS }] }))).toEqual([]);
    // 100 away the screen shows about 52 up and down from the eye.
    expect(types(scene({ things: [{ x: 164, y: 64, type: IMP }], floor: 80 }))).toEqual(['MT_TROOP']);
    const over = scene({ things: [{ x: 164, y: 64, type: IMP }] });
    monstersInView(over)[0]!.z = 200 * FRACUNIT;
    expect(types(over)).toEqual([]);
  });

  it('not what’s too small to point at', () => {
    const game = scene({ things: [{ x: 240, y: 64, type: BONUS }], light: 255 });
    const [bonus] = inView(game);
    expect(bonus).toBeDefined();
    // It's 16 high, so 4 pixels at 640 away. That's too far for this map, so shrink it instead.
    bonus!.height = 5 * FRACUNIT;
    expect(inView(game)).toHaveLength(1);
    bonus!.height = 4 * FRACUNIT;
    expect(inView(game)).toEqual([]);
  });

  it('looking changes nothing', () => {
    const game = scene({ things: [{ x: 164, y: 64, type: IMP }] });
    const before = game.rng.state;
    expect(thingsInView(game)).toEqual(thingsInView(game));
    expect(game.rng.state).toEqual(before);
  });
});

describe('thingsInView: light', () => {
  const imp = [{ x: 164, y: 64, type: IMP }];

  it('not what’s in the dark, unless it glows', () => {
    expect(types(scene({ things: imp, light: 0 }))).toEqual([]);
    expect(types(scene({ things: [{ x: 164, y: 64, type: TORCH }], light: 0 }))).toEqual(['MT_MISC43']);
  });

  it('nearer is brighter: in dim light you see it only up close', () => {
    const far = scene({ things: [{ x: 240, y: 64, type: IMP }], light: 64 });
    const near = scene({ things: [{ x: 110, y: 64, type: IMP }], light: 64 });
    expect(types(far)).toEqual([]);
    expect(types(near)).toEqual(['MT_TROOP']);
  });

  it('a muzzle flash lights it for a moment, and so do the goggles', () => {
    const game = scene({ things: [{ x: 240, y: 64, type: IMP }], light: 96 });
    game.player!.extralight = 2;
    expect(types(game)).toEqual(['MT_TROOP']);
    game.player!.extralight = 0;
    expect(types(game)).toEqual([]);
    game.player!.fixedcolormap = 1;
    expect(types(game)).toEqual(['MT_TROOP']);
  });

  it('monstersInView is the same view, monsters only, as the game’s own objects', () => {
    const [imp1] = monstersInView(scene({ things: [...imp, { x: 114, y: 100, type: BONUS }] }));
    expect(imp1).toBeInstanceOf(Mobj);
    expect(monstersInView(scene({ things: imp, light: 0 }))).toEqual([]);
  });
});

describe('thingsInView: kinds', () => {
  it('a monster, a body, an item, scenery', () => {
    const game = scene({ things: [{ x: 164, y: 64, type: IMP }, { x: 114, y: 100, type: BONUS }, { x: 180, y: 90, type: TORCH }] });
    const kinds = (): Record<string, VisibleThing['kind']> => Object.fromEntries(thingsInView(game).map(({ type, kind }) => [type, kind]));
    expect(kinds()).toEqual({ MT_TROOP: 'monster', MT_MISC2: 'item', MT_MISC43: 'other' });
  });
});

describeIfWad('freedoom2.wad', 'what it says against what’s drawn', (wadPath) => {
  const wad = new Uint8Array(readFileSync(wadPath)).buffer;

  it.each(['MAP02', 'MAP07', 'MAP10', 'MAP14', 'MAP20'])('%s: everything it mentions is in the picture', (map) => {
    const headless = new HeadlessGame({ wad, map, skill: sk_hard, loadout: loadoutFor(map, sk_hard) });
    const { game } = headless;
    // Fuzz never draws the same way twice, so frames with a blur in them can't be compared.
    for (const thing of game.world!.thinkers) if (thing instanceof Mobj) thing.flags &= ~MF_SHADOW;
    let checked = 0;
    let hidden = 0;
    for (let look = 0; look < 6; look++) {
      for (const thing of inView(game).slice(0, 25)) {
        const before = headless.screen().framebuffer.pixels.slice();
        const { z } = thing;
        thing.z = -30000 * FRACUNIT; // out of the picture
        const without = headless.screen().framebuffer.pixels;
        const pixels = before.reduce((n, p, i) => n + (p === without[i] ? 0 : 1), 0);
        thing.z = z;
        checked++;
        if (pixels === 0) hidden++;
      }
      for (let i = 0; i < 8; i++) headless.tick({ ...emptyTicCmd(), angleturn: 1280 });
    }
    expect(checked).toBeGreaterThan(3);
    // What's left is behind another thing: the text may mention it, as sprites don't block sight.
    expect(hidden / checked).toBeLessThan(0.1);
  });
});
