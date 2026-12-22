import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { Game } from '../../game/Game';
import { BT_USE, emptyTicCmd } from '../../game/ticcmd';
import { loadLevel } from '../../map/Level';
import { ANG180 } from '../../math/angle';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import { placePlayer } from '../player';
import { VerticalDoor } from './doors';

describeIfWad('freedoom2.wad', 'MAP01’s doors (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  /** A game on MAP01 with the player 40 units east of the blazing door at x = 704..720 (lines 165, 167), facing it. */
  function atTheDoor() {
    const level = loadLevel(wad, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    placePlayer(level, game.player!, toFixed(760), toFixed(-160), ANG180);
    const door = level.lines[165]!.backsector!;
    return { level, game, door };
  }

  it('the door in front is a closed blazing door (special 117)', () => {
    const { level, door } = atTheDoor();
    expect(level.lines[165]!.special).toBe(117);
    expect(door.ceilingheight).toBe(door.floorheight);
  });

  it('pressing use opens it fast, it waits, then closes and its thinker goes (printed)', () => {
    const { game, door } = atTheDoor();
    const heights: number[] = [];
    game.tick({ ...emptyTicCmd(), buttons: BT_USE });
    heights.push(door.ceilingheight);
    expect(door.specialdata).toBeInstanceOf(VerticalDoor);
    while (door.specialdata && heights.length < 400) {
      game.tick(emptyTicCmd());
      heights.push(door.ceilingheight);
    }
    const top = Math.max(...heights);
    const rise = heights.findIndex((h) => h === top);
    console.log(
      `floor ${door.floorheight / FRACUNIT}, opens to ${top / FRACUNIT} in ${rise + 1} tics, ` +
        `closed again after ${heights.length} tics\n` +
        `first tics: ${heights.slice(0, rise + 2).map((h) => h / FRACUNIT).join(' ')}`,
    );
    expect(top - door.floorheight).toBeGreaterThan(56 * FRACUNIT); // tall enough to walk through
    expect(heights[0]! - door.floorheight).toBe(8 * FRACUNIT); // 4 × VDOORSPEED on the first tic
    expect(door.ceilingheight).toBe(door.floorheight); // closed again
    expect(door.specialdata).toBeNull();
    expect([...game.world!.thinkers].some((t) => t instanceof VerticalDoor)).toBe(false);
  });

  it('can be walked through once open', () => {
    const { game } = atTheDoor();
    game.tick({ ...emptyTicCmd(), buttons: BT_USE });
    for (let i = 0; i < 15; i++) game.tick(emptyTicCmd()); // fully open
    for (let i = 0; i < 20; i++) game.tick({ ...emptyTicCmd(), forwardmove: 25 });
    expect(game.player!.mo.x).toBeLessThan(toFixed(704)); // out the other side
  });
});
