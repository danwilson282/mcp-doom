import { describe, expect, it } from '@jest/globals';
import { DOOR_SECTOR, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps } from '../../../../test/helpers/mapBuilder';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { emptyTicCmd } from '../../game/ticcmd';
import { loadLevel } from '../../map/Level';
import { FRACUNIT } from '../../math/fixed';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { IRONTICS, pw_ironfeet } from '../items';
import { CF_GODMODE, playerThink } from '../player';
import { newWorld, spawnMapThings, type World } from '../spawn';
import { playerInSpecialSector } from './sectorSpecials';

/** The door map with the player standing in the west room, whose special is `special`. */
function standingIn(special: number): World {
  const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), sk_medium, new Random());
  spawnMapThings(world);
  world.level.sectors[DOOR_SECTOR.west]!.special = special;
  return world;
}

/** Health after standing in `special` at `leveltime`, from a fresh 100. */
function healthAt(special: number, leveltime: number): number {
  const world = standingIn(special);
  world.leveltime = leveltime;
  const player = world.players[0]!;
  playerInSpecialSector(world, player);
  return player.mo.health;
}

describe('playerInSpecialSector (P_PlayerInSpecialSector): damaging floors', () => {
  it('7 (nukage) takes 5, 5 (hellslime) 10, 16 (super hellslime), 4 (strobe hurt) and 11 (exit) 20', () => {
    expect([7, 5, 16, 4, 11].map((special) => 100 - healthAt(special, 0))).toEqual([5, 10, 20, 20, 20]);
  });

  it('11 turns god mode off, on every tic; slime doesn’t', () => {
    const cheatsAfter = (special: number): number => {
      const world = standingIn(special);
      const player = world.players[0]!;
      player.cheats = CF_GODMODE;
      world.leveltime = 1; // not a bite tic
      playerInSpecialSector(world, player);
      return player.cheats;
    };
    expect([cheatsAfter(11), cheatsAfter(16)]).toEqual([0, CF_GODMODE]);
  });

  it('only bites on every 32nd tic of the level (leveltime & 0x1f is 0)', () => {
    const hurtOn = [];
    for (let tic = 0; tic < 100; tic++) if (healthAt(7, tic) < 100) hurtOn.push(tic);
    expect(hurtOn).toEqual([0, 32, 64, 96]);
  });

  it('only with the feet on the floor: falling onto slime doesn’t hurt until you land', () => {
    const world = standingIn(16);
    const player = world.players[0]!;
    player.mo.z = FRACUNIT; // one unit up
    playerInSpecialSector(world, player);
    expect(player.mo.health).toBe(100);
    player.mo.z = 0;
    playerInSpecialSector(world, player);
    expect(player.mo.health).toBe(80);
  });

  it('rolls P_Random once per bite (the flinch), and never on the tics between', () => {
    const world = standingIn(7);
    const player = world.players[0]!;
    const before = world.rng.state.prndindex;
    for (let tic = 1; tic < 32; tic++) {
      world.leveltime = tic;
      playerInSpecialSector(world, player);
    }
    expect(world.rng.state.prndindex).toBe(before);
    world.leveltime = 32;
    playerInSpecialSector(world, player);
    expect(world.rng.state.prndindex).toBe((before + 1) & 0xff);
  });
});

describe('playerInSpecialSector: the radiation suit', () => {
  /** Health and P_Random rolls, tic by tic, standing on `special` for `tics` tics with the suit on or off. */
  function stand(special: number, suit: boolean, tics: number) {
    const world = standingIn(special);
    const player = world.players[0]!;
    player.cmd = emptyTicCmd();
    if (suit) player.powers[pw_ironfeet] = IRONTICS;
    const rows: { tic: number; health: number; suit: number }[] = [];
    for (let tic = 0; tic < tics; tic++) {
      world.leveltime = tic;
      playerThink(world, player, tic);
      rows.push({ tic, health: player.health, suit: player.powers[pw_ironfeet]! });
    }
    return { world, rows };
  }

  it('keeps nukage (7) and hellslime (5) off: health per tic, with and without', () => {
    const without = stand(5, false, 97).rows;
    const withSuit = stand(5, true, 97).rows;
    const table = [0, 1, 31, 32, 33, 64, 96].map((t) => `${String(t).padStart(3)}  ${String(without[t]!.health).padStart(6)}  ${String(withSuit[t]!.health).padStart(6)}  ${withSuit[t]!.suit}`);
    console.log(['hellslime (5), standing still', 'tic  no suit    suit  suit tics left', ...table].join('\n'));
    expect([0, 32, 64, 96].map((t) => without[t]!.health)).toEqual([90, 80, 70, 60]);
    expect(withSuit.every((r) => r.health === 100)).toBe(true);
    expect(stand(7, true, 33).rows.at(-1)!.health).toBe(100);
  });

  it('VANILLA QUIRK: on 16 and 4 the suit leaks: with it on, P_Random is rolled every tic you stand there', () => {
    for (const [suit, rolls] of [[false, 0], [true, 31]] as const) {
      const world = standingIn(16);
      const player = world.players[0]!;
      if (suit) player.powers[pw_ironfeet] = IRONTICS;
      const before = world.rng.state.prndindex;
      for (let tic = 1; tic < 32; tic++) {
        world.leveltime = tic; // none of them a bite tic
        playerInSpecialSector(world, player);
      }
      expect(world.rng.state.prndindex).toBe((before + rolls) & 0xff);
      expect(player.health).toBe(100);
    }
  });

  it('…and on a bite tic, a roll under 5 (2% of them) lets the 20 damage through the suit', () => {
    // The next roll is rndtable[(prndindex + 1) & 0xff]: rndtable[0] is 0, rndtable[1] is 8.
    for (const [prndindex, health] of [[255, 80], [0, 100]] as const) {
      const world = standingIn(16);
      const player = world.players[0]!;
      player.powers[pw_ironfeet] = IRONTICS;
      world.rng.state = { ...world.rng.state, prndindex };
      world.leveltime = 0;
      playerInSpecialSector(world, player);
      expect(player.health).toBe(health);
    }
  });

  it('doesn’t help on 11 (the episode finale’s floor)', () => {
    expect(stand(11, true, 1).rows[0]!.health).toBe(80);
  });
});

describe('playerInSpecialSector: secrets', () => {
  it('9 counts once: the first tic you stand in it adds to secretcount and clears the special', () => {
    const world = standingIn(9);
    const player = world.players[0]!;
    expect(player.secretcount).toBe(0);
    playerInSpecialSector(world, player);
    expect(player.secretcount).toBe(1);
    expect(world.level.sectors[DOOR_SECTOR.west]!.special).toBe(0);
  });

  it('like the slime, a secret counts only once you’re on its floor', () => {
    const world = standingIn(9);
    const player = world.players[0]!;
    player.mo.z = 8 * FRACUNIT;
    playerInSpecialSector(world, player);
    expect(player.secretcount).toBe(0);
  });
});

describe('playerInSpecialSector: anything else', () => {
  it('a special it doesn’t know is an error (vanilla quits with I_Error)', () => {
    const world = standingIn(6);
    expect(() => playerInSpecialSector(world, world.players[0]!)).toThrow('P_PlayerInSpecialSector: unknown special 6');
  });
});

describe('playerThink and the sector under the player', () => {
  it('checks the sector every tic it has a special, after moving', () => {
    const world = standingIn(9);
    const player = world.players[0]!;
    player.cmd = emptyTicCmd();
    playerThink(world, player, world.leveltime);
    expect(player.secretcount).toBe(1);
    playerThink(world, player, world.leveltime); // special 0 now: not called
    expect(player.secretcount).toBe(1);
  });
});

describe('playerInSpecialSector: the episode finale’s exit (11)', () => {
  it('ends the level once health is 10 or less, checked on every tic', () => {
    const exitAt = (health: number, leveltime: number): string | null => {
      const world = standingIn(11);
      const player = world.players[0]!;
      player.health = player.mo.health = health;
      world.leveltime = leveltime;
      playerInSpecialSector(world, player);
      return world.exit;
    };
    expect([exitAt(100, 0), exitAt(31, 0), exitAt(30, 0), exitAt(11, 1), exitAt(10, 1)]).toEqual([null, null, 'normal', null, 'normal']);
  });
});
