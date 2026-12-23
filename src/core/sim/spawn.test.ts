import { describe, expect, it } from '@jest/globals';
import { mapLumps, type MapThingSpec } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import { sk_baby, sk_easy, sk_hard, sk_medium, sk_nightmare, type Skill, SKILLS } from '../game/skill';
import { MTF_AMBUSH, MTF_EASY, MTF_HARD, MTF_NORMAL, MTF_NOTSINGLE } from '../map/loadThings';
import type { MapThing, Sector } from '../map/types';
import { ANG45, ANG90, ANG180, ANG270 } from '../math/angle';
import { emptyTicCmd } from '../game/ticcmd';
import { FRACUNIT } from '../math/fixed';
import { Random, rndtable } from '../math/random';
import { Wad } from '../wad/Wad';
import { infoForDoomednum, MT_PLAYER, type MobjInfo, mobjinfo, mobjType, sprnames, stateNum } from './info';
import { Mobj } from './Mobj';
import { maxammo, wp_nochange, wp_pistol } from './items';
import { setThingPosition, unsetThingPosition } from './map';
import { MF_AMBUSH, MF_COUNTKILL, MF_DROPOFF, MF_NOBLOCKMAP, MF_NOSECTOR, MF_SOLID } from './mobjFlags';
import { damageMobj } from './interaction';
import { PLAYERRADIUS, PST_DEAD, VIEWHEIGHT } from './player';
import {
  countMapThings,
  newWorld,
  ONCEILINGZ,
  ONFLOORZ,
  spawnMapThing,
  spawnMapThings,
  spawnPlayer,
  spawnMobj,
  type World,
} from './spawn';

const F = FRACUNIT;
const BARREL = infoForDoomednum(2035)!;

/** The two-room fixture (west room floor 0, east room floor 24, ceilings 128) with these things. */
const levelWith = (things: MapThingSpec[] = []): Level =>
  loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, things }))), 'MAP01');

/** A mobj of type `info` at (x, y) in map units, not linked anywhere yet. */
function mobjAt(x: number, y: number, info: MobjInfo = BARREL): Mobj {
  const mo = new Mobj(info);
  mo.x = x * F;
  mo.y = y * F;
  return mo;
}

/** A sector's thing list, first to last, as x positions in map units. */
function sectorList(sector: Sector): number[] {
  const xs: number[] = [];
  for (let mo = sector.thinglist; mo; mo = mo.snext) xs.push(mo.x / F);
  return xs;
}

/** A block's thing list (by index into blocklinks), first to last, as x positions in map units. */
function blockList(level: Level, block: number): number[] {
  const xs: number[] = [];
  for (let mo = level.blocklinks[block] ?? null; mo; mo = mo.bnext) xs.push(mo.x / F);
  return xs;
}

describe('setThingPosition (P_SetThingPosition)', () => {
  it('finds the subsector under the centre and pushes the thing onto the front of its sector list', () => {
    const level = levelWith();
    const [a, b, c] = [mobjAt(32, 32), mobjAt(64, 64), mobjAt(192, 64)];
    for (const mo of [a, b, c]) setThingPosition(level, mo);
    expect(a.subsector.sector).toBe(level.sectors[0]);
    expect(c.subsector.sector).toBe(level.sectors[1]);
    expect(sectorList(level.sectors[0]!)).toEqual([64, 32]); // newest first
    expect(sectorList(level.sectors[1]!)).toEqual([192]);
    expect([b.sprev, b.snext, a.sprev]).toEqual([null, a, b]);
  });

  it('pushes it onto the front of the list of the one block its centre is in', () => {
    // Blocks are 128 wide from (-8, -8): x 32 and 64 are column 0, x 192 column 1.
    const level = levelWith();
    for (const mo of [mobjAt(32, 32), mobjAt(64, 64), mobjAt(192, 64)]) setThingPosition(level, mo);
    expect(blockList(level, 0)).toEqual([64, 32]);
    expect(blockList(level, 1)).toEqual([192]);
    expect(level.blocklinks[0]!.bnext!.bprev).toBe(level.blocklinks[0]);
  });

  it('MF_NOSECTOR keeps it out of the sector list and MF_NOBLOCKMAP out of the blockmap', () => {
    const level = levelWith();
    const noSector = mobjAt(32, 32, { ...BARREL, flags: MF_NOSECTOR });
    const noBlock = mobjAt(64, 64, { ...BARREL, flags: MF_NOBLOCKMAP });
    setThingPosition(level, noSector);
    setThingPosition(level, noBlock);
    expect(noSector.subsector.sector).toBe(level.sectors[0]); // still knows where it is
    expect(sectorList(level.sectors[0]!)).toEqual([64]);
    expect(blockList(level, 0)).toEqual([32]);
  });

  it('a thing off the blockmap grid is in no block', () => {
    const level = levelWith();
    const mo = mobjAt(-100, 64); // left of the grid's origin; still in the west room's leaf
    setThingPosition(level, mo);
    expect([mo.bnext, mo.bprev]).toEqual([null, null]);
    expect(level.blocklinks.every((m) => m === null)).toBe(true);
  });
});

describe('unsetThingPosition (P_UnsetThingPosition)', () => {
  it('unlinks from the middle, the front and the back of both lists', () => {
    const level = levelWith();
    const [a, b, c] = [mobjAt(16, 16), mobjAt(32, 32), mobjAt(48, 48)];
    for (const mo of [a, b, c]) setThingPosition(level, mo); // lists: c b a
    unsetThingPosition(level, b);
    expect(sectorList(level.sectors[0]!)).toEqual([48, 16]);
    expect(blockList(level, 0)).toEqual([48, 16]);
    unsetThingPosition(level, c);
    expect(sectorList(level.sectors[0]!)).toEqual([16]);
    expect(blockList(level, 0)).toEqual([16]);
    unsetThingPosition(level, a);
    expect(level.sectors[0]!.thinglist).toBeNull();
    expect(level.blocklinks[0]).toBeNull();
  });

  it('moving a thing is unset, change x and y, set: it ends up in the new sector and block', () => {
    const level = levelWith();
    const mo = mobjAt(64, 64);
    setThingPosition(level, mo);
    unsetThingPosition(level, mo);
    mo.x = 192 * F;
    setThingPosition(level, mo);
    expect(sectorList(level.sectors[0]!)).toEqual([]);
    expect(sectorList(level.sectors[1]!)).toEqual([192]);
    expect(blockList(level, 0)).toEqual([]);
    expect(blockList(level, 1)).toEqual([192]);
  });
});

/** A world on the two-room map, at this skill, single player. */
const worldWith = (things: MapThingSpec[] = [], skill: Skill = sk_medium): World =>
  newWorld(levelWith(things), skill, new Random());

/** A THINGS record: on every skill unless `options` says otherwise. */
const thing = (type: number, x = 64, y = 64, extra: Partial<MapThing> = {}): MapThing => ({
  x,
  y,
  angle: 0,
  type,
  options: MTF_EASY | MTF_NORMAL | MTF_HARD,
  ...extra,
});

describe('spawnMobj (P_SpawnMobj)', () => {
  it("copies the type's body, starts it in its spawn state, files it, and stands it on the floor of the sector it is in", () => {
    const world = worldWith();
    const mo = spawnMobj(world, 192 * F, 64 * F, ONFLOORZ, BARREL);
    expect([mo.radius, mo.height, mo.flags]).toEqual([BARREL.radius, BARREL.height, BARREL.flags]);
    expect([mo.state, mo.tics, mo.sprite, mo.frame]).toEqual([stateNum('S_BAR1'), 6, sprnames.indexOf('BAR1'), 0]);
    expect([mo.floorz, mo.ceilingz, mo.z]).toEqual([24 * F, 128 * F, 24 * F]); // the east room
    expect(world.level.sectors[1]!.thinglist).toBe(mo);
    expect([...world.thinkers]).toEqual([mo]);
  });

  it("starts its reactiontime (how long it can't act) from its type: 8 for a monster, 0 for the player", () => {
    const world = worldWith();
    expect(spawnMobj(world, 64 * F, 64 * F, ONFLOORZ, mobjinfo[mobjType('MT_POSSESSED')]!).reactiontime).toBe(8);
    expect(spawnMobj(world, 64 * F, 64 * F, ONFLOORZ, mobjinfo[MT_PLAYER]!).reactiontime).toBe(0);
  });

  it('ONCEILINGZ hangs it its own height below the ceiling; any other z is used as given', () => {
    const world = worldWith();
    const gore = infoForDoomednum(50)!; // 84 tall
    expect(spawnMobj(world, 64 * F, 64 * F, ONCEILINGZ, gore).z).toBe((128 - 84) * F);
    expect(spawnMobj(world, 64 * F, 64 * F, 40 * F, BARREL).z).toBe(40 * F);
  });

  it('rolls P_Random once per spawn, for lastlook (which player a monster looks at first)', () => {
    const world = worldWith();
    const a = spawnMobj(world, 64 * F, 64 * F, ONFLOORZ, BARREL);
    const b = spawnMobj(world, 64 * F, 64 * F, ONFLOORZ, BARREL);
    expect(world.rng.state.prndindex).toBe(2);
    expect([a.lastlook, b.lastlook]).toEqual([rndtable[1]! % 4, rndtable[2]! % 4]);
  });
});

describe('spawnMapThing (P_SpawnMapThing)', () => {
  it('makes a mobj from the record: fixed position, spawn point kept', () => {
    const world = worldWith();
    const mt = thing(2035, 32, 96);
    const mo = spawnMapThing(world, mt)!;
    expect([mo.x, mo.y, mo.info.name]).toEqual([32 * F, 96 * F, 'MT_BARREL']);
    expect(mo.spawnpoint).toBe(mt);
  });

  it('starts an animated thing a random way into its first state: tics = 1 + P_Random() % tics', () => {
    // A barrel's S_BAR1 lasts 6 tics. Its spawn rolls lastlook (rndtable[1]), then the start (rndtable[2]).
    const world = worldWith();
    const mo = spawnMapThing(world, thing(2035))!;
    expect(world.rng.state.prndindex).toBe(2);
    expect(mo.tics).toBe(1 + (rndtable[2]! % 6));
    expect(mo.state).toBe(stateNum('S_BAR1'));
  });

  it('a thing in a state that lasts forever (a short red column, -1) rolls nothing more', () => {
    const world = worldWith();
    const mo = spawnMapThing(world, thing(33))!;
    expect([mo.tics, world.rng.state.prndindex]).toEqual([-1, 1]);
  });

  it('so a row of identical torches starts out of step', () => {
    const world = worldWith();
    const tics = [32, 64, 96, 128].map((x) => spawnMapThing(world, thing(46, x, 64))!.tics);
    expect(new Set(tics).size).toBeGreaterThan(1);
    expect(Math.min(...tics)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...tics)).toBeLessThanOrEqual(4);
  });

  it('VANILLA QUIRK: the angle is rounded down to a multiple of 45° (ANG45 × (angle / 45))', () => {
    const world = worldWith();
    const facing = (angle: number): number => spawnMapThing(world, thing(2035, 64, 64, { angle }))!.angle;
    expect([90, 100, 44, 180, 359].map(facing)).toEqual([ANG90, ANG90, 0, ANG180, (7 * ANG45) >>> 0]);
  });

  it('MTF_AMBUSH becomes MF_AMBUSH', () => {
    const world = worldWith();
    expect(spawnMapThing(world, thing(3001, 64, 64, { options: MTF_NORMAL | MTF_AMBUSH }))!.flags & MF_AMBUSH).toBe(MF_AMBUSH);
    expect(spawnMapThing(world, thing(3001))!.flags & MF_AMBUSH).toBe(0);
  });

  it('skill bits: easy for skills 1–2, normal for 3, hard for 4–5', () => {
    const spawnsOn = (options: number): boolean[] =>
      SKILLS.map((skill) => spawnMapThing(worldWith([], skill), thing(2035, 64, 64, { options })) !== null);
    expect(spawnsOn(MTF_EASY)).toEqual([true, true, false, false, false]);
    expect(spawnsOn(MTF_NORMAL)).toEqual([false, false, true, false, false]);
    expect(spawnsOn(MTF_HARD)).toEqual([false, false, false, true, true]);
    expect(spawnsOn(0)).toEqual([false, false, false, false, false]);
    expect([sk_baby, sk_easy, sk_medium, sk_hard, sk_nightmare]).toEqual(SKILLS);
  });

  it('multiplayer-only things spawn only in a netgame; keys (MF_NOTDMATCH) not in deathmatch', () => {
    const notSingle = thing(2035, 64, 64, { options: MTF_EASY | MTF_NORMAL | MTF_HARD | MTF_NOTSINGLE });
    expect(spawnMapThing(worldWith(), notSingle)).toBeNull();
    expect(spawnMapThing({ ...worldWith(), netgame: true }, notSingle)).not.toBeNull();
    const key = thing(5);
    expect(spawnMapThing({ ...worldWith(), netgame: true }, key)).not.toBeNull();
    expect(spawnMapThing({ ...worldWith(), netgame: true, deathmatch: true }, key)).toBeNull();
  });

  it('-nomonsters: no monsters (MF_COUNTKILL), and no lost souls (which don’t count as kills); everything else as usual', () => {
    const world = { ...worldWith(), nomonsters: true };
    expect(spawnMapThing(world, thing(3001))).toBeNull(); // imp
    expect(spawnMapThing(world, thing(3006))).toBeNull(); // lost soul
    expect(mobjinfo[mobjType('MT_SKULL')]!.flags & MF_COUNTKILL).toBe(0);
    expect(spawnMapThing(world, thing(2035))).not.toBeNull(); // barrel
    expect(spawnMapThing(worldWith(), thing(3006))).not.toBeNull();
  });

  it('player starts (1–4) and deathmatch starts (11) are remembered whatever their skill bits; only players in the game spawn', () => {
    const world = worldWith();
    const p1 = thing(1, 64, 64, { options: 0 });
    const p2 = thing(2, 10, 20, { options: 0 });
    const dm = thing(11, 30, 40);
    expect(spawnMapThing(world, p2)).toBeNull(); // player 2 isn't playing
    expect(spawnMapThing(world, dm)).toBeNull();
    const body = spawnMapThing(world, p1);
    expect(body?.info.name).toBe('MT_PLAYER');
    expect(world.playerstarts).toEqual([p1, p2, null, null]);
    expect(world.deathmatchstarts).toEqual([dm]);
    expect([...world.thinkers]).toEqual([body]);
  });

  it('in deathmatch a player start is only remembered: players spawn at deathmatch starts instead', () => {
    const world = { ...worldWith(), deathmatch: true };
    expect(spawnMapThing(world, thing(1))).toBeNull();
    expect(world.players[0]).toBeNull();
  });

  it('counts the monsters (MF_COUNTKILL) and items (MF_COUNTITEM) for the end-of-level tally', () => {
    const world = worldWith();
    for (const type of [3001, 3004, 2014, 2035]) spawnMapThing(world, thing(type)); // imp, zombieman, health bonus, barrel
    expect([world.totalkills, world.totalitems]).toEqual([2, 1]);
  });

  it('an unknown thing type is an error, as in vanilla', () => {
    expect(() => spawnMapThing(worldWith(), thing(9999))).toThrow('P_SpawnMapThing: Unknown type 9999 at (64, 64)');
  });
});

describe('spawnPlayer (P_SpawnPlayer)', () => {
  /** Spawns a world's things on the two-room map and returns player 1. */
  function player1(things: MapThingSpec[]) {
    const world = worldWith(things);
    spawnMapThings(world);
    return { world, p: world.players[0]! };
  }

  it('stands its body on the player 1 start, in fixed point, not moving: an MT_PLAYER mobj that points back at it', () => {
    const { p } = player1([{ x: 64, y: -32, angle: 90, type: 1 }]);
    expect([p.mo.x, p.mo.y, p.mo.angle]).toEqual([64 * F, -32 * F, ANG90]);
    expect([p.mo.momx, p.mo.momy, p.mo.momz]).toEqual([0, 0, 0]);
    expect(p.mo.info).toBe(mobjinfo[MT_PLAYER]);
    expect([p.mo.radius, p.mo.height]).toEqual([PLAYERRADIUS, 56 * F]);
    expect(p.mo.player).toBe(p);
    expect(p.cmd).toEqual(emptyTicCmd());
  });

  it('starts the player with full health on both the player and the body, no armour, nothing found (G_PlayerReborn)', () => {
    const { p } = player1([{ x: 64, y: -32, angle: 90, type: 1 }]);
    expect([p.health, p.mo.health]).toEqual([100, 100]);
    expect([p.armorpoints, p.armortype]).toEqual([0, 0]);
    expect([p.itemcount, p.secretcount, p.bonuscount]).toEqual([0, 0, 0]);
  });

  it('starts the player with a fist, a pistol and 50 bullets, no backpack and no power-ups (G_PlayerReborn)', () => {
    const { p } = player1([{ x: 64, y: -32, angle: 90, type: 1 }]);
    // Fist and pistol owned, of the nine.
    expect(p.weaponowned).toEqual([true, true, false, false, false, false, false, false, false]);
    // G_PlayerReborn readies the pistol; P_SetupPsprites has it coming up, so nothing is pending.
    expect([p.readyweapon, p.pendingweapon]).toEqual([wp_pistol, wp_nochange]);
    // Bullets, shells, cells, rockets.
    expect(p.ammo).toEqual([50, 0, 0, 0]);
    expect(p.maxammo).toEqual([200, 50, 300, 50]);
    expect(p.maxammo).not.toBe(maxammo); // a copy: the backpack doubles the player's own
    expect(p.backpack).toBe(false);
    expect(p.powers).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('brings the pistol up from the bottom of the screen, with no flash (P_SetupPsprites)', () => {
    const { p } = player1([{ x: 64, y: -32, angle: 90, type: 1 }]);
    expect(p.psprites.map((psp) => psp.state)).toEqual([stateNum('S_PISTOLUP'), 0]);
    expect(p.psprites[0]!.sy).toBe(122 * F); // WEAPONBOTTOM, less the first A_Raise
  });

  it('starts the player with no keys and nothing to say (G_PlayerReborn)', () => {
    const { p } = player1([{ x: 64, y: -32, angle: 90, type: 1 }]);
    expect(p.cards).toEqual([false, false, false, false, false, false]);
    expect(p.message).toBeNull();
  });

  it('uses the type-1 thing, not other players’ starts or monsters', () => {
    const { world, p } = player1([
      { x: 10, y: 10, angle: 0, type: 2 }, // player 2 start
      { x: 20, y: 20, angle: 0, type: 3004 },
      { x: 30, y: 40, angle: 180, type: 1 },
    ]);
    expect([p.mo.x, p.mo.y, p.mo.angle]).toEqual([30 * F, 40 * F, ANG180]);
    expect(world.players.slice(1)).toEqual([null, null, null]);
  });

  it('snaps the facing down to a multiple of 45° (integer division)', () => {
    const facing = (angle: number): number => player1([{ x: 0, y: 0, angle, type: 1 }]).p.mo.angle;
    expect(facing(0)).toBe(0);
    expect(facing(44)).toBe(0);
    expect(facing(89)).toBe(ANG45);
    expect(facing(270)).toBe(ANG270);
    expect(facing(359)).toBe((7 * ANG45) >>> 0);
  });

  it('stands on the floor of the sector it starts in, eyes VIEWHEIGHT up, with MF_DROPOFF', () => {
    // The east room of the two-room map: floor 24, ceiling 128.
    const { p } = player1([{ x: 192, y: 64, angle: 0, type: 1 }]);
    expect([p.mo.z, p.mo.floorz, p.mo.ceilingz]).toEqual([24 * F, 24 * F, 128 * F]);
    expect([p.viewheight, p.deltaviewheight, p.viewz, p.bob]).toEqual([VIEWHEIGHT, 0, (24 + 41) * F, 0]);
    expect(p.mo.flags & MF_DROPOFF).toBeTruthy();
  });

  it('files the body like any mobj: in the thinker list, its sector’s thing list and its block’s', () => {
    const { world, p } = player1([{ x: 192, y: 64, angle: 0, type: 1 }]);
    expect([...world.thinkers]).toEqual([p.mo]);
    expect(world.level.sectors[1]!.thinglist).toBe(p.mo);
    expect(world.level.blocklinks[1]).toBe(p.mo); // x = 192 is in the second 128-wide block from x = −8
  });

  it('rolls P_Random like any spawn, in its THINGS place: one more thing before a monster shifts its rolls', () => {
    const imp = { x: 32, y: 32, angle: 0, type: 3001 };
    const without = worldWith([imp]);
    spawnMapThings(without);
    const withPlayer = worldWith([{ x: 64, y: 64, angle: 0, type: 1 }, imp]);
    spawnMapThings(withPlayer);
    // The imp rolls twice (lastlook, then its random start); the player once.
    expect([without.rng.state.prndindex, withPlayer.rng.state.prndindex]).toEqual([2, 3]);
    const lastlook = (w: World) => [...w.thinkers].map((t) => (t instanceof Mobj ? t.lastlook : -1)).at(-1);
    expect([lastlook(without), lastlook(withPlayer)]).toEqual([rndtable[1]! % 4, rndtable[2]! % 4]);
  });
});

describe('spawnPlayer: the same player in a new body', () => {
  it('a living player already in the world keeps what they have; a dead one is replaced by a fresh one', () => {
    const before = worldWith();
    const player = spawnPlayer(before, thing(1))!;
    Object.assign(player, { health: 42, killcount: 5, message: 'hello' });
    player.ammo[1] = 7;
    const after = worldWith();
    after.players[0] = player;
    const arrived = spawnPlayer(after, thing(1))!;
    expect(arrived === player).toBe(true);
    expect(arrived).toMatchObject({ health: 42, killcount: 0, message: null });
    expect([arrived.ammo[1], arrived.mo.health]).toEqual([7, 42]);
    player.playerstate = PST_DEAD;
    const again = worldWith();
    again.players[0] = player;
    expect(spawnPlayer(again, thing(1))!.health).toBe(100);
  });

  it('VANILLA QUIRK: two starts, two bodies: hurting the first ("voodoo doll") hurts the player in the second', () => {
    const w = worldWith();
    const doll = spawnPlayer(w, thing(1, 40, 64))!.mo;
    const player = spawnPlayer(w, thing(1, 200, 64))!;
    expect(player.mo === doll).toBe(false);
    damageMobj(w, doll, 30);
    expect([player.health, player.mo.health]).toEqual([70, 100]);
  });
});

describe('nightmare respawning (P_MobjThinker, P_NightmareRespawn)', () => {
  /** An imp from the map at (200, 64) facing 100°, killed and lying at (64, 64), in its last frame. */
  function deadImp(skill: Skill = sk_nightmare): { w: World; body: Mobj } {
    const w = worldWith([], skill);
    const body = spawnMapThing(w, thing(3001, 200, 64, { angle: 100, options: 7 | MTF_AMBUSH }))!;
    unsetThingPosition(w.level, body);
    body.x = 64 * F;
    body.y = 64 * F;
    setThingPosition(w.level, body);
    body.z = body.floorz = 0;
    damageMobj(w, body, 60);
    while (body.tics !== -1) body.think();
    return { w, body };
  }
  const imps = (w: World): Mobj[] => [...w.thinkers].filter((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_TROOP' && !t.removed);
  const fogs = (w: World): number[] => [...w.thinkers].filter((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_TFOG').map((t) => t.x / F);
  /** Thinks for the body until it goes, at most `max` tics; how many it took, or null. */
  function waitFor(w: World, body: Mobj, max = 20000): number | null {
    for (let n = 1; n <= max; n++) {
      w.leveltime++;
      body.think();
      if (body.removed) return n;
    }
    return null;
  }

  it('comes back whole where the map put it, facing as it did, in a flash at both ends', () => {
    const { w, body } = deadImp();
    w.sounds.length = 0;
    expect(waitFor(w, body)).not.toBeNull();
    expect(w.sounds.map(({ sfx, origin }) => [sfx, origin!.x / F])).toEqual([['telept', 64], ['telept', 200]]);
    const [imp, ...others] = imps(w);
    expect(others).toEqual([]);
    expect([imp!.x / F, imp!.y / F, imp!.health, imp!.reactiontime]).toEqual([200, 64, 60, 18]);
    expect(imp!.angle).toBe(ANG90); // 100° snapped down, as at the start
    expect(imp!.flags & MF_AMBUSH).toBe(MF_AMBUSH);
    expect(imp!.spawnpoint === body.spawnpoint).toBe(true); // so it can come back again
    expect(fogs(w)).toEqual([64, 200]);
  });

  it('not for 12 seconds; after that it rolls once every 32 tics, and 5 rolls in 256 bring it back', () => {
    const { w, body } = deadImp();
    body.movecount = 0;
    const rolls: number[] = [];
    for (let n = 1; !body.removed && n < 20000; n++) {
      const before = w.rng.state.prndindex;
      w.leveltime = n;
      body.think();
      if (w.rng.state.prndindex !== before) rolls.push(n);
    }
    expect(body.removed).toBe(true);
    expect(rolls[0]).toBe(448); // the first multiple of 32 from 420 on
    expect(rolls.every((n) => n % 32 === 0)).toBe(true);
    expect(rolls.slice(1).every((n, i) => n - rolls[i]! === 32)).toBe(true);
  });

  it('only on nightmare, and only monsters that count as kills', () => {
    const hard = deadImp(sk_hard);
    expect(waitFor(hard.w, hard.body, 3000)).toBeNull();
    const { w } = deadImp();
    const barrel = spawnMobj(w, 100 * F, 64 * F, ONFLOORZ, BARREL);
    barrel.tics = -1;
    expect(waitFor(w, barrel, 3000)).toBeNull();
  });

  it('waits while something solid stands on its spot, then comes', () => {
    const { w, body } = deadImp();
    const blocker = spawnMobj(w, 200 * F, 64 * F, ONFLOORZ, mobjinfo[mobjType('MT_TROOP')]!);
    expect(waitFor(w, body, 20000)).toBeNull();
    blocker.flags &= ~MF_SOLID;
    expect(waitFor(w, body)).not.toBeNull();
  });

  it('VANILLA QUIRK: a monster the map didn’t place comes back at (0, 0)', () => {
    const { w, body } = deadImp();
    body.spawnpoint = null;
    w.level.blockmap.blocklists.forEach((_, i, lists) => (lists[i] = new Int16Array(0))); // no walls: (0, 0) is the room's corner
    expect(waitFor(w, body)).not.toBeNull();
    expect(imps(w).map((mo) => [mo.x, mo.y, mo.angle])).toEqual([[0, 0, 0]]);
  });
});

describe('spawnMobj: reaction time', () => {
  it('nightmare monsters have none', () => {
    const imp = (skill: Skill): number => spawnMobj(worldWith([], skill), 64 * F, 64 * F, ONFLOORZ, mobjinfo[mobjType('MT_TROOP')]!).reactiontime;
    expect([imp(sk_hard), imp(sk_nightmare)]).toEqual([8, 0]);
  });
});

describe('spawnMapThings (P_LoadThings)', () => {
  it("spawns the level's things in THINGS order", () => {
    const world = worldWith([
      { x: 32, y: 32, angle: 0, type: 1 },
      { x: 64, y: 64, angle: 0, type: 2035 },
      { x: 96, y: 96, angle: 0, type: 2028 },
    ]);
    spawnMapThings(world);
    // The player's body is spawned in its THINGS place, so it thinks first here.
    expect([...world.thinkers].map((t) => (t instanceof Mobj ? t.info.name : '?'))).toEqual(['MT_PLAYER', 'MT_BARREL', 'MT_MISC31']);
    expect(world.playerstarts[0]).toMatchObject({ x: 32, y: 32 });
    expect(sectorList(world.level.sectors[0]!)).toEqual([96, 64, 32]);
  });
});

describe('countMapThings: what spawnMapThings would make, without spawning', () => {
  it('matches a real spawn at every skill, single player and multiplayer', () => {
    const things: MapThingSpec[] = [
      { x: 64, y: 64, type: 1 },
      { x: 32, y: 32, type: 3001, options: MTF_EASY }, // imp, easy
      { x: 40, y: 40, type: 3004, options: MTF_HARD }, // zombieman, hard
      { x: 48, y: 48, type: 2014, options: MTF_NORMAL | MTF_HARD }, // health bonus
      { x: 56, y: 56, type: 2035, options: MTF_EASY | MTF_NORMAL | MTF_HARD | MTF_NOTSINGLE }, // barrel, multiplayer
      { x: 60, y: 60, type: 5 }, // blue key
    ];
    for (const netgame of [false, true]) {
      for (const skill of SKILLS) {
        const world = newWorld(levelWith(things), skill, new Random(), netgame);
        spawnMapThings(world);
        const real = { mobjs: world.thinkers.size, kills: world.totalkills, items: world.totalitems };
        expect(countMapThings(world.level.things, skill, netgame)).toEqual(real);
      }
    }
    // Each count includes player 1's body.
    expect(SKILLS.map((skill) => countMapThings(levelWith(things).things, skill).mobjs)).toEqual([3, 3, 3, 4, 4]);
    expect(countMapThings(levelWith(things).things, sk_medium, true, true).mobjs).toBe(2); // deathmatch: the bonus and the barrel; no player from its start, no key
  });
});
