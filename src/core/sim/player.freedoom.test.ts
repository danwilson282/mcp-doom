import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { Game } from '../game/Game';
import { emptyTicCmd } from '../game/ticcmd';
import { loadLevel } from '../map/Level';
import { ANG180 } from '../math/angle';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { placePlayer, type PlayerState, playerState, VIEWHEIGHT } from './player';

describeIfWad('freedoom2.wad', 'walking MAP01’s stairs (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  /**
   * East of the start room (floor 0) a staircase goes down in 16-unit steps:
   * −16 from x = −32, −32 from 64, −48 from 160. Walk east down it for 40
   * tics, turn round, walk back up for 60: the player after each tic. A
   * whole game runs it, so the body moves in its turn in the thinker list.
   */
  function stairs(): PlayerState[] {
    const level = loadLevel(wad, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    const p = game.player!;
    placePlayer(level, p, toFixed(-96), toFixed(-128), 0);
    const after: PlayerState[] = [];
    const walk = (tics: number, angleturn = 0): void => {
      for (let i = 0; i < tics; i++) {
        game.tick({ ...emptyTicCmd(), forwardmove: 25, angleturn: i === 0 ? angleturn : 0 });
        after.push(playerState(p));
      }
    };
    walk(40);
    walk(60, ANG180 >>> 16);
    return after;
  }

  it('goes down every step and back up them, in order', () => {
    const floors = stairs().map((p) => p.floorz / FRACUNIT);
    expect(floors.filter((f, i) => f !== floors[i - 1])).toEqual([0, -16, -32, -48, -32, -16, 0]);
  });

  it('down: each step is a short fall, too gentle to squat', () => {
    const path = stairs().slice(0, 50);
    const falling = path.filter((p) => p.momz < 0);
    expect(Math.min(...falling.map((p) => p.momz))).toBe(toFixed(-6));
    expect(path.every((p) => p.deltaviewheight >= 0)).toBe(true);
  });

  it('up: the feet snap up each step and the eyes ease up after them', () => {
    const path = stairs().slice(50);
    const ups = path.map((p, i) => i).filter((i) => i > 0 && path[i]!.z > path[i - 1]!.z);
    expect(ups).toHaveLength(3);
    for (const i of ups) {
      expect(path[i]!.z - path[i - 1]!.z).toBe(toFixed(16)); // one tic, a whole step
      expect(path[i]!.viewheight).toBe(VIEWHEIGHT - toFixed(16)); // eyes left where they were
      expect(path[i + 7]!.viewheight).toBe(VIEWHEIGHT); // and back within 7 tics
    }
  });

  it('is deterministic: pinned to the bit', () => {
    const end = stairs().at(-1)!;
    expect(stairs().at(-1)).toEqual(end);
    // If this changes, height maths changed and recorded demos would desync.
    // (Unchanged since Lesson 34: the mobj thinker moves the body exactly as
    // playerThink used to.)
    // Back in the start room at x ≈ −109, eyes fully recovered (viewheight 41).
    expect([end.x, end.y, end.z, end.viewz, end.viewheight, end.deltaviewheight]).toEqual([
      -7143379, -8389903, 0, 2502616, VIEWHEIGHT, 0,
    ]);
  });
});
