import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { Game } from '../../game';
import { emptyTicCmd } from '../../game/ticcmd';
import { loadLevel } from '../../map/Level';
import { toFixed } from '../../math/fixed';
import { Wad } from '../../wad/Wad';
import { placePlayer } from '../player';

/** MAP03's nukage pool: sector 163 (special 7, floor −8), and a spot in the middle of it. */
const NUKAGE = { sector: 163, x: 2559, y: -67 };
/** MAP01's secrets (special 9), and a spot in each: 85 is the secret door itself, 130 and 175 the rooms. */
const SECRETS = [
  { sector: 85, x: 624, y: -608 },
  { sector: 130, x: 1087, y: 472 },
  { sector: 175, x: 472, y: -1352 },
];

describeIfWad('freedoom2.wad', 'damaging floors and secrets (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  /** The map in a new game. With -nomonsters: since Lesson 46b MAP03's imps see the pool and throw at you, which would muddle the floor's own bites. */
  function start(map: string) {
    const level = loadLevel(wad, map);
    const game = new Game();
    game.nomonsters = true;
    game.loadLevel(level);
    return { level, game };
  }

  it('standing in MAP03’s nukage takes 5 health every 32nd tic, from the first (printed)', () => {
    const { level, game } = start('MAP03');
    expect(level.sectors[NUKAGE.sector]!.special).toBe(7);
    const player = game.player!;
    placePlayer(level, player, toFixed(NUKAGE.x), toFixed(NUKAGE.y), 0);
    expect(player.mo.subsector.sector).toBe(level.sectors[NUKAGE.sector]);

    const rows: string[] = ['tic  leveltime  health'];
    const hurtOn: number[] = [];
    let health = player.mo.health;
    for (let tic = 0; tic < 100; tic++) {
      const leveltime = game.leveltime;
      game.tick(emptyTicCmd());
      const hurt = player.mo.health < health;
      if (hurt) hurtOn.push(leveltime);
      health = player.mo.health;
      if (tic < 3 || hurt || (tic > 29 && tic < 34) || (tic > 61 && tic < 66))
        rows.push(`${String(tic).padStart(3)}  ${String(leveltime).padStart(9)}  ${String(health).padStart(6)}${hurt ? '  ← bite' : ''}`);
    }
    console.log(rows.join('\n'));
    expect(hurtOn).toEqual([0, 32, 64, 96]);
    expect(player.mo.health).toBe(100 - 4 * 5);
  });

  it('MAP01 has three secrets; walking into each counts it once', () => {
    const { level, game } = start('MAP01');
    expect(game.world!.totalsecret).toBe(3);
    const player = game.player!;
    const found: number[] = [];
    for (const { sector, x, y } of SECRETS) {
      expect(level.sectors[sector]!.special).toBe(9);
      placePlayer(level, player, toFixed(x), toFixed(y), 0);
      game.tick(emptyTicCmd());
      found.push(player.secretcount);
      expect(level.sectors[sector]!.special).toBe(0);
    }
    expect(found).toEqual([1, 2, 3]);

    // Going back counts nothing: the specials are gone.
    placePlayer(level, player, toFixed(SECRETS[1]!.x), toFixed(SECRETS[1]!.y), 0);
    game.tick(emptyTicCmd());
    expect(player.secretcount).toBe(3);
  });
});
