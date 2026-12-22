import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { emptyTicCmd, Game } from '../../game';
import { loadLevel } from '../../map/Level';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import { Ceiling } from './ceilings';
import { crossSpecialLine } from './crossing';

/** A walk-over line on MAP04 (W1 25, "crush and raise"), tagged 7. */
const CRUSH_LINE = 269;
/** The sector it crushes: sector 82, floor 0, ceiling 88. */
const CRUSHER = 82;

describeIfWad('freedoom2.wad', 'MAP04’s crusher (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  it('is wired as expected: W1 25 tagged 7, on a sector 88 tall', () => {
    const level = loadLevel(wad, 'MAP04');
    expect(level.lines[CRUSH_LINE]).toMatchObject({ special: 25, tag: 7 });
    expect(level.sectors[CRUSHER]).toMatchObject({ tag: 7, floorheight: 0, ceilingheight: toFixed(88) });
  });

  it('crossing line 269 starts a crusher that cycles 88 → 8 → 88, forever (printed)', () => {
    const level = loadLevel(wad, 'MAP04');
    const game = new Game();
    game.loadLevel(level);
    const line = level.lines[CRUSH_LINE]!;
    crossSpecialLine(game.world!, line, 0, game.player!.mo);
    expect(line.special).toBe(0); // W1: used up
    const sector = level.sectors[CRUSHER]!;
    const crusher = sector.specialdata;
    expect(crusher).toBeInstanceOf(Ceiling);
    expect(crusher).toMatchObject({ type: 'crushAndRaise', crush: true, topheight: toFixed(88), bottomheight: toFixed(8) });

    const rows: string[] = [];
    const turns: number[] = [];
    let direction = (crusher as Ceiling).direction;
    for (let tic = 0; tic < 200; tic++) {
      game.tick(emptyTicCmd());
      const now = (crusher as Ceiling).direction;
      if (now !== direction) turns.push(tic);
      direction = now;
      if (tic % 20 === 0 || turns.at(-1) === tic) rows.push(`tic ${String(tic).padStart(3)}  ceiling ${sector.ceilingheight / FRACUNIT}  dir ${now}`);
    }
    console.log(`MAP04, crusher sector ${CRUSHER} after line ${CRUSH_LINE}:\n${rows.join('\n')}`);
    // 80 units down at 1 a tic, then the tic that notices; the same back up.
    expect(turns).toEqual([80, 161]);
    expect(sector.specialdata).toBe(crusher); // still running
  });
});
