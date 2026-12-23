import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { Game } from '../../game/Game';
import { BT_USE, emptyTicCmd } from '../../game/ticcmd';
import { loadLevel } from '../../map/Level';
import { ANG180 } from '../../math/angle';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import { it_bluecard } from '../items';
import { placePlayer } from '../player';
import { VerticalDoor } from './doors';

describeIfWad('freedoom2.wad', 'MAP01’s doors (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  /** A game on MAP01 with the player 40 units east of the blazing door at x = 704..720 (lines 165, 167), facing it. */
  function atTheDoor() {
    const level = loadLevel(wad, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    game.tick(emptyTicCmd()); // a tic with no keys first: a new player's use counts as already held (Lesson 47)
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

describeIfWad('freedoom2.wad', 'MAP04’s blue door and blue keycard (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  /** A game on MAP04, and the blue door: the sector behind lines 417 (west face) and 418 (east face). */
  function map04() {
    const level = loadLevel(wad, 'MAP04');
    const game = new Game();
    game.loadLevel(level);
    return { level, game, player: game.player!, door: level.lines[417]!.backsector! };
  }

  /** Stands the player 38 units west of the door (x = −32), facing it, and presses use. */
  function useDoor({ level, game, player }: ReturnType<typeof map04>): void {
    game.tick(emptyTicCmd()); // a tic with no keys first: a new player's use counts as already held (Lesson 47)
    placePlayer(level, player, toFixed(-70), toFixed(640), 0);
    game.tick({ ...emptyTicCmd(), buttons: BT_USE });
    game.tick(emptyTicCmd()); // let go
  }

  it('the door is special 26 (blue, open-wait-close) from both sides, and shut', () => {
    const { level, door } = map04();
    expect([level.lines[417]!.special, level.lines[418]!.special]).toEqual([26, 26]);
    expect(door.ceilingheight).toBe(door.floorheight);
  });

  it('refuses without the key, opens after walking over the blue keycard (printed)', () => {
    const m = map04();
    const { game, player, door } = m;
    useDoor(m);
    expect(door.specialdata).toBeNull();
    expect(game.hud.message).toBe('You need a blue key to open this door');

    // East of the keycard at (−524, 948), on the floor below its ledge, walking west: up the 24-unit step and over it.
    placePlayer(m.level, player, toFixed(-440), toFixed(948), ANG180);
    let tics = 0;
    while (!player.cards[it_bluecard] && tics < 40) {
      game.tick({ ...emptyTicCmd(), forwardmove: 25 });
      tics++;
    }
    expect(player.cards).toEqual([true, false, false, false, false, false]);
    expect(player.bonuscount).toBe(12); // a new key: set to 6, then 6 more

    useDoor(m);
    const opening = door.specialdata;
    if (!(opening instanceof VerticalDoor)) throw new Error('the blue door didn’t open');
    let rising = 1; // useDoor ran one tic of it
    while (opening.direction === 1 && rising < 100) {
      game.tick(emptyTicCmd());
      rising++;
    }
    console.log(
      `refused: "You need a blue key to open this door"\n` +
        `keycard picked up after ${tics} tics of walking\n` +
        `door opens ${(door.ceilingheight - door.floorheight) / FRACUNIT} units in ${rising} tics`,
    );
    expect(door.ceilingheight - door.floorheight).toBe(92 * FRACUNIT); // 96 − 4
  });
});
