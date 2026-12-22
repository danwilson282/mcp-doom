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
import { playerThink } from '../player';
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
