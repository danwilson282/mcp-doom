import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { Game, noKeys, TicCmdBuilder } from '../../game';
import { loadLevel } from '../../map/Level';
import { ANG270 } from '../../math/angle';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import { placePlayer } from '../player';
import { FloorMove } from './floors';

/** A walk-over line (W1 19, "lower floor to the highest floor around") at y = −688, tagged 2. */
const TRIPWIRE = 506;
/** The floor it lowers: sector 34, a 16-unit strip far to the north-west (floor −32; highest neighbour −64). */
const STRIP = 34;

describeIfWad('freedoom2.wad', 'MAP01’s walk-over floor (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  it('is wired as expected: W1 19 tagged 2', () => {
    const level = loadLevel(wad, 'MAP01');
    expect(level.lines[TRIPWIRE]).toMatchObject({ special: 19, tag: 2 });
    expect(level.sectors[STRIP]).toMatchObject({ tag: 2, floorheight: toFixed(-32) });
  });

  it('walking south over line 506 lowers sector 34 to −64, 1 unit a tic, once (printed)', () => {
    const level = loadLevel(wad, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    placePlayer(level, game.player!, toFixed(1376), toFixed(-660), ANG270);
    const strip = level.sectors[STRIP]!;
    const builder = new TicCmdBuilder();
    const rows: string[] = [];
    let started = -1;
    let done = -1;
    for (let tic = 0; tic < 60; tic++) {
      game.tick(builder.build({ ...noKeys(), forward: tic < 8 }));
      if (strip.specialdata instanceof FloorMove && started < 0) started = tic;
      if (started >= 0 && !strip.specialdata && done < 0) done = tic;
      if (tic % 5 === 0 || tic === started || tic === done) {
        const y = Math.round(game.player!.mo.y / FRACUNIT);
        rows.push(`tic ${String(tic).padStart(2)}  player y ${y}  line ${level.lines[TRIPWIRE]!.special}  floor ${strip.floorheight / FRACUNIT}`);
      }
    }
    console.log(`MAP01, walking south over line ${TRIPWIRE}:\n${rows.join('\n')}`);
    // 32 units at 1 a tic: started the tic the line was crossed, 32 moves, then the tic that notices.
    expect(level.lines[TRIPWIRE]!.special).toBe(0);
    expect(strip.floorheight).toBe(toFixed(-64));
    expect(done - started).toBe(32);
  });
});
