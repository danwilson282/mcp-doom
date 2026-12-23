import { describe, expect, it } from '@jest/globals';
import { mapLumps, type MapThingSpec } from '../../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import { ANG90, ANGLETOFINESHIFT } from '../../math/angle';
import { toFixed } from '../../math/fixed';
import { Random } from '../../math/random';
import { finecosine, finesine } from '../../math/tables';
import { Wad } from '../../wad/Wad';
import { mobjinfo, mobjType } from '../info';
import { Mobj } from '../Mobj';
import { tryMove } from '../map';
import { MF_SHOOTABLE } from '../mobjFlags';
import { newWorld, ONFLOORZ, spawnMapThings, spawnMobj, type World } from '../spawn';
import { crossSpecialLine } from './crossing';
import { evTeleport } from './teleport';

/** The destination thing's type (THINGS type 14). */
const DEST = 14;

/**
 * The two-room map as a teleporter: its middle line (6, x = 128, front side
 * east) is a WR teleport (97) with tag 7, and the east room (sector 1,
 * floor 24) has tag 7 and a destination at (224, 64) facing north. The
 * player starts in the east room, facing west at the line.
 */
function world(things: MapThingSpec[] = [{ x: 224, y: 64, angle: 90, type: DEST }]): World {
  const spec = {
    ...TWO_ROOM_MAP,
    linedefs: TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, special: 97, tag: 7 } : l)),
    sectors: TWO_ROOM_MAP.sectors.map((s, i) => (i === 1 ? { ...s, tag: 7 } : s)),
    things: [{ x: 140, y: 64, angle: 180, type: 1 }, ...things],
  };
  const w = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', spec))), 'MAP01'), sk_medium, new Random());
  spawnMapThings(w);
  return w;
}

const teleportLine = (w: World) => w.level.lines[6]!;
const fogs = (w: World): Mobj[] => [...w.thinkers].filter((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_TFOG');
const heard = (w: World): string[] => w.sounds.splice(0).map(({ sfx }) => sfx);
const spawn = (w: World, type: string, x: number, y: number): Mobj => spawnMobj(w, toFixed(x), toFixed(y), ONFLOORZ, mobjinfo[mobjType(type)]!);

describe('evTeleport (EV_Teleport)', () => {
  it('crossed from the front: the thing lands on the destination, on its floor, facing its way, stopped, the player frozen for 18 tics', () => {
    const w = world();
    const player = w.players[0]!;
    const mo = player.mo;
    mo.momx = toFixed(8);
    mo.momz = toFixed(-2);
    expect(evTeleport(w, teleportLine(w), 0, mo)).toBe(true);
    expect([mo.x, mo.y, mo.z, mo.floorz, mo.angle]).toEqual([toFixed(224), toFixed(64), toFixed(24), toFixed(24), ANG90]);
    expect([mo.momx, mo.momy, mo.momz]).toEqual([0, 0, 0]);
    expect(mo.reactiontime).toBe(18);
    expect(player.viewz).toBe(mo.z + player.viewheight);
  });

  it('spawns teleport fog where the thing was and 20 units in front of where it lands', () => {
    const w = world();
    const mo = w.players[0]!.mo;
    const [oldx, oldy, oldz] = [mo.x, mo.y, mo.z];
    evTeleport(w, teleportLine(w), 0, mo);
    const an = ANG90 >>> ANGLETOFINESHIFT;
    expect(fogs(w).map((f) => [f.x, f.y, f.z])).toEqual([
      [oldx, oldy, oldz],
      [toFixed(224) + 20 * finecosine[an]!, toFixed(64) + 20 * finesine[an]!, toFixed(24)],
    ]);
  });

  it('crossed from the back, nothing happens: you can step off the destination pad', () => {
    const w = world();
    const mo = w.players[0]!.mo;
    expect(evTeleport(w, teleportLine(w), 1, mo)).toBe(false);
    expect([mo.x, mo.reactiontime, fogs(w).length]).toEqual([toFixed(140), 0, 0]);
  });

  it('missiles never teleport', () => {
    const w = world();
    const rocket = spawn(w, 'MT_ROCKET', 140, 32);
    expect(evTeleport(w, teleportLine(w), 0, rocket)).toBe(false);
    expect(rocket.x).toBe(toFixed(140));
  });

  it('a monster teleports too, momentum zeroed, but isn’t frozen: only a player gets the 18 tics', () => {
    const w = world();
    const imp = spawn(w, 'MT_TROOP', 140, 32);
    imp.momx = toFixed(3);
    expect(evTeleport(w, teleportLine(w), 0, imp)).toBe(true);
    expect([imp.x, imp.y, imp.angle, imp.momx]).toEqual([toFixed(224), toFixed(64), ANG90, 0]);
    expect(imp.reactiontime).toBe(8); // its own, untouched
  });

  it('with no destination in the tagged sectors, nothing happens (one in an untagged sector doesn’t count)', () => {
    const w = world([{ x: 64, y: 64, angle: 0, type: DEST }]); // in the west room, which has no tag
    const mo = w.players[0]!.mo;
    expect(evTeleport(w, teleportLine(w), 0, mo)).toBe(false);
    expect(mo.x).toBe(toFixed(140));
  });

  it('a monster whose destination is occupied doesn’t go, and makes no fog', () => {
    const w = world();
    const imp = spawn(w, 'MT_TROOP', 140, 32);
    const blocker = spawn(w, 'MT_POSSESSED', 224, 64);
    expect(blocker.flags & MF_SHOOTABLE).toBeTruthy();
    expect(evTeleport(w, teleportLine(w), 0, imp)).toBe(false);
    expect([imp.x, fogs(w).length, blocker.health]).toEqual([toFixed(140), 0, 20]);
  });

  it('a player telefrags whatever stands on the destination', () => {
    const w = world();
    const blocker = spawn(w, 'MT_POSSESSED', 230, 70);
    expect(evTeleport(w, teleportLine(w), 0, w.players[0]!.mo)).toBe(true);
    expect(blocker.health).toBeLessThanOrEqual(0);
  });

  it('with two destinations in the sector, the first in the thinker list wins (the first in THINGS)', () => {
    const w = world([
      { x: 160, y: 96, angle: 0, type: DEST },
      { x: 224, y: 64, angle: 90, type: DEST },
    ]);
    const mo = w.players[0]!.mo;
    evTeleport(w, teleportLine(w), 0, mo);
    expect([mo.x, mo.y, mo.angle]).toEqual([toFixed(160), toFixed(96), 0]);
  });

  it('the destination is a thinker that knows its subsector, but is filed in no sector or block list (nothing bumps into it)', () => {
    const w = world();
    const dest = [...w.thinkers].find((t): t is Mobj => t instanceof Mobj && t.info.name === 'MT_TELEPORTMAN')!;
    expect(dest.subsector.sector).toBe(w.level.sectors[1]); // it still knows where it is
    expect(w.level.sectors[1]!.thinglist).not.toBe(dest);
    expect(dest.angle).toBe(ANG90);
  });
});

describe('the teleport lines in crossSpecialLine (39, 97, 125, 126)', () => {
  it('WR 97: walking across the line from the front teleports you in the middle of the move, and the line stays live', () => {
    const w = world();
    const mo = w.players[0]!.mo;
    expect(tryMove(w.level, mo, toFixed(120), toFixed(64))).toBe(true);
    expect([mo.x, mo.y, mo.angle]).toEqual([toFixed(224), toFixed(64), ANG90]);
    expect(teleportLine(w).special).toBe(97);
  });

  it('W1 39: teleports once, then the line is spent', () => {
    const w = world();
    teleportLine(w).special = 39;
    crossSpecialLine(w, teleportLine(w), 0, w.players[0]!.mo);
    expect(w.players[0]!.mo.x).toBe(toFixed(224));
    expect(teleportLine(w).special).toBe(0);
  });

  it('VANILLA QUIRK: a W1 teleport crossed from the back does nothing, but is spent all the same', () => {
    const w = world();
    teleportLine(w).special = 39;
    crossSpecialLine(w, teleportLine(w), 1, w.players[0]!.mo);
    expect(w.players[0]!.mo.x).toBe(toFixed(140));
    expect(teleportLine(w).special).toBe(0);
  });

  it.each([125, 126])('%i is for monsters only: the player is ignored (the line isn’t used up), a monster goes', (special) => {
    const w = world();
    teleportLine(w).special = special;
    crossSpecialLine(w, teleportLine(w), 0, w.players[0]!.mo);
    expect([w.players[0]!.mo.x, teleportLine(w).special]).toEqual([toFixed(140), special]);
    const imp = spawn(w, 'MT_TROOP', 140, 32);
    crossSpecialLine(w, teleportLine(w), 0, imp);
    expect(imp.x).toBe(toFixed(224));
    expect(teleportLine(w).special).toBe(special === 125 ? 0 : 126); // 125 is W1, 126 WR
  });

  it('a missile that may cross lines (a mancubus shot) reaches the teleport, which turns it away', () => {
    const w = world();
    const shot = spawn(w, 'MT_FATSHOT', 140, 32);
    crossSpecialLine(w, teleportLine(w), 0, shot);
    expect(shot.x).toBe(toFixed(140));
  });
});

describe('the teleport sound', () => {
  it('once at each fog', () => {
    const w = world();
    const mo = w.players[0]!.mo;
    w.sounds.length = 0;
    evTeleport(w, teleportLine(w), 1, mo); // from behind: nothing
    expect(w.sounds).toEqual([]);
    evTeleport(w, teleportLine(w), 0, mo);
    const [from, to] = fogs(w);
    expect(w.sounds.map(({ origin }) => (origin === from ? 'from' : origin === to ? 'to' : 'elsewhere'))).toEqual(['from', 'to']);
    expect(heard(w)).toEqual(['telept', 'telept']);
  });
});
