import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { Game, noKeys, TicCmdBuilder } from '../../game';
import { loadLevel } from '../../map/Level';
import { ANG270 } from '../../math/angle';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import { placePlayer } from '../player';
import { VerticalDoor } from './doors';

/** A computer switch (S1 103, "open door") on the face of a step, its switch on the lower texture. */
const SWITCH = 839;
/** The door it opens, far to the south-east: sector 208 (tag 4). */
const DOOR = 208;

describeIfWad('freedoom2.wad', 'MAP01’s door switch (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  /** A game on MAP01, the player 40 units north of the switch, facing it (south). */
  function atTheSwitch() {
    const level = loadLevel(wad, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    placePlayer(level, game.player!, toFixed(216), toFixed(-576), ANG270);
    const line = level.lines[SWITCH]!;
    return { level, game, line, side: level.sides[line.sidenum[0]]! };
  }

  it('is wired as expected: S1 103 tagged 4, showing SW2COMP', () => {
    const { level, line, side } = atTheSwitch();
    expect(line).toMatchObject({ special: 103, tag: 4 });
    expect(side.bottomtexture).toBe('SW2COMP');
    expect(level.sectors[DOOR]).toMatchObject({ tag: 4, ceilingheight: toFixed(-80) });
  });

  it('pressing use flips it to SW1COMP for good and opens the door; pressing again does nothing', () => {
    const { level, game, line, side } = atTheSwitch();
    const builder = new TicCmdBuilder();
    game.tick(builder.build(noKeys())); // a tic with no keys first: a new player's use counts as already held (Lesson 47)
    game.tick(builder.build({ ...noKeys(), use: true }));
    expect(side.bottomtexture).toBe('SW1COMP');
    expect(line.special).toBe(0);
    expect(level.sectors[DOOR]!.specialdata).toBeInstanceOf(VerticalDoor);
    expect(game.world!.buttonlist.filter((b) => b.btimer)).toEqual([]); // S1: no button
    for (let tic = 0; tic < 60; tic++) game.tick(builder.build({ ...noKeys(), use: tic % 2 === 1 }));
    expect(side.bottomtexture).toBe('SW1COMP');
    expect(level.sectors[DOOR]!.ceilingheight / FRACUNIT).toBeGreaterThan(-80);
  });
});
