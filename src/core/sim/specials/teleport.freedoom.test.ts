import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { Game, noKeys, TicCmdBuilder } from '../../game';
import { loadLevel } from '../../map/Level';
import { ANG180 } from '../../math/angle';
import { FRACUNIT, toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import { Mobj } from '../Mobj';
import { placePlayer } from '../player';
import { TELEPORT_FREEZE } from './teleport';

/** MAP01's north-east teleport pad: sector 133 (tag 5), edged by four WR 97 lines with tag 3. */
const PAD_LINES = [492, 553, 596, 629];
/** The pad they send you to: sector 167 (tag 3, floor −144), with destination thing 108 at (544, −608) facing east. */
const DEST_SECTOR = 167;

describeIfWad('freedoom2.wad', 'MAP01’s teleporters (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  /** A game on MAP01 with the player 32 units east of the pad, facing west at it. */
  function eastOfThePad() {
    const level = loadLevel(wad, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    placePlayer(level, game.player!, toFixed(1376), toFixed(1120), ANG180);
    return { level, game };
  }

  it('is wired as expected: the pad’s edges are WR teleports to the sector with the destination thing', () => {
    const { level } = eastOfThePad();
    for (const i of PAD_LINES) expect(level.lines[i]).toMatchObject({ special: 97, tag: 3 });
    expect(level.sectors[DEST_SECTOR]).toMatchObject({ tag: 3, floorheight: toFixed(-144) });
    expect(level.things[108]).toMatchObject({ x: 544, y: -608, angle: 0, type: 14 });
  });

  it('holding forward onto the pad: you land on the destination facing east, frozen 18 tics, then walk off east (printed)', () => {
    const { game } = eastOfThePad();
    const builder = new TicCmdBuilder();
    const mo = game.player!.mo;
    const rows: string[] = [];
    const fogs = () => [...game.world!.thinkers].filter((t) => t instanceof Mobj && t.info.name === 'MT_TFOG').length;
    let landed = -1;
    let fogOnLanding = 0;
    for (let tic = 0; tic < 40; tic++) {
      game.tick(builder.build({ ...noKeys(), forward: true }));
      if (landed < 0 && mo.reactiontime) {
        landed = tic;
        fogOnLanding = fogs();
      }
      rows.push(
        `tic ${String(tic).padStart(2)}  x ${(mo.x / FRACUNIT).toFixed(1).padStart(7)}  y ${(mo.y / FRACUNIT).toFixed(1).padStart(7)}` +
          `  z ${String(mo.z / FRACUNIT).padStart(4)}  facing ${mo.angle === 0 ? 'east' : 'west'}  frozen ${mo.reactiontime}`,
      );
    }
    console.log(rows.join('\n'));

    expect(landed).toBeGreaterThan(0);
    // Each frozen tic counts down instead of moving: 18 tics standing still on the spot.
    const frozen = rows.slice(landed, landed + TELEPORT_FREEZE + 1);
    expect(new Set(frozen.map((r) => r.slice(8, 34))).size).toBe(1);
    expect(rows[landed]).toContain('x   544.0  y  -608.0  z -144  facing east  frozen 18');
    expect(mo.x).toBeGreaterThan(toFixed(544)); // free again, and walking east
    // A hair north, not dead east: the sine table's 0° entry is 25 (of 65536), not 0.
    expect(mo.y - toFixed(-608)).toBe(1045);
    expect(fogOnLanding).toBe(2); // one on the pad you left, one in front of you
  });
});
