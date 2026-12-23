import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { Game, noKeys, TicCmdBuilder } from '../../game';
import { loadLevel } from '../../map/Level';
import { ANG90 } from '../../math/angle';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import { placePlayer } from '../player';
import { Plat } from './plats';

/** MAP01's lift: sector 114 (tag 18), between the small room to its south (130, floor −64) and a ledge to its north (132, floor 72). */
const LIFT = 114;
/** A walk-over line (WR 120, blazing lift) across the small room, 88 units short of the lift. */
const TRIPWIRE = 949;
/** The middle of the lift's south face, a button (SR 123) you press from the room. */
const BUTTON = 1223;

describeIfWad('freedoom2.wad', 'MAP01’s lift (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  /** A game on MAP01 with the player in the small room south of the lift at (1088, y), facing north at it. */
  function inTheRoom(y: number) {
    const level = loadLevel(wad, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    placePlayer(level, game.player!, toFixed(1088), toFixed(y), ANG90);
    return { level, game, lift: level.sectors[LIFT]! };
  }

  it('is wired as expected: a tripwire and a button, both tagged for the lift', () => {
    const { level, lift } = inTheRoom(478);
    expect(level.lines[TRIPWIRE]).toMatchObject({ special: 120, tag: 18 });
    expect(level.lines[BUTTON]).toMatchObject({ special: 123, tag: 18 });
    expect(lift).toMatchObject({ tag: 18, floorheight: toFixed(72) });
  });

  it('walking over the tripwire calls the lift down; it waits, then carries you up (printed)', () => {
    const { level, game, lift } = inTheRoom(478);
    const builder = new TicCmdBuilder();
    const mo = game.player!.mo;
    const rows: string[] = [];
    let started = -1;
    let last = '';
    for (let tic = 0; tic < 200 && !(started >= 0 && !lift.specialdata); tic++) {
      game.tick(builder.build({ ...noKeys(), forward: tic < 30 })); // walk north for 30 tics
      const plat = lift.specialdata;
      if (plat instanceof Plat && started < 0) started = tic;
      const status = plat instanceof Plat ? plat.status : started < 0 ? 'still' : 'done';
      if (status !== last || tic % 10 === 0) {
        rows.push(
          `tic ${String(tic).padStart(3)}  player y ${String(Math.round(mo.y / FRACUNIT)).padStart(3)} z ${String(mo.z / FRACUNIT).padStart(3)}  lift ${String(lift.floorheight / FRACUNIT).padStart(3)}  ${status}`,
        );
      }
      last = status;
    }
    console.log(rows.join('\n'));
    expect(started).toBe(4); // the tic the player's centre passed y = 488
    expect(lift.specialdata).toBeNull(); // done
    expect(lift.floorheight).toBe(toFixed(72));
    expect(mo.subsector.sector).toBe(lift); // standing on it…
    expect(mo.z).toBe(toFixed(72)); // …at the top
    expect(level.lines[TRIPWIRE]!.special).toBe(120); // WR: still armed
  });

  it('pressing use on the lift’s face does the same: down 8 a tic to the room’s floor', () => {
    const { level, game, lift } = inTheRoom(530); // 46 units from the face (y = 576)
    const builder = new TicCmdBuilder();
    game.tick(builder.build(noKeys())); // a tic with no keys first: a new player's use counts as already held (Lesson 47)
    game.tick(builder.build({ ...noKeys(), use: true }));
    expect(lift.specialdata).toBeInstanceOf(Plat);
    expect(lift.specialdata).toMatchObject({ low: toFixed(-64), high: toFixed(72), type: 'blazeDWUS' });
    expect(lift.floorheight).toBe(toFixed(72 - 8));
    expect(level.lines[BUTTON]!.special).toBe(123); // SR: still a button
  });
});
