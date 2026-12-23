// Teleporters: a line that moves whoever crosses it to a destination thing
// in the sector its tag names. Our p_telept.c (EV_Teleport), which is the
// whole of that file.
import { startSound } from '../../audio/sounds';
import type { Line } from '../../map/types';
import { ANGLETOFINESHIFT } from '../../math/angle';
import { finecosine, finesine } from '../../math/tables';
import { mobjinfo, mobjType } from '../info';
import { type LineSide, type TeleportWorld, teleportMove } from '../map';
import { Mobj } from '../Mobj';
import { MF_MISSILE } from '../mobjFlags';
import { spawnMobj } from '../spawn';

const MT_TELEPORTMAN = mobjType('MT_TELEPORTMAN');
const MT_TFOG = mobjType('MT_TFOG');

/** How long a teleported player can't move or turn (`reactiontime`): 18 tics, about half a second. */
export const TELEPORT_FREEZE = 18;

/**
 * `thing` crossed teleport `line` from `side`: moves it to the line's
 * destination; returns whether it went. Our `EV_Teleport` (p_telept.c).
 *
 * - Missiles never teleport.
 * - Only from the front (side 0), so you can step off the destination pad
 *   without being sent straight back.
 * - The destination is the first teleport-destination thing (MT_TELEPORTMAN,
 *   THINGS type 14) standing in a sector with the line's tag: sectors in
 *   order, and within one, the thinker list's order.
 * - `teleportMove` puts the thing there, stomping whatever is in the way;
 *   if it refuses (a monster onto someone), that's the end: no other
 *   destination is tried.
 * - Then: feet on the floor, facing the destination's way, momentum gone,
 *   and a player frozen for 18 tics. Fog (MT_TFOG) appears where it was,
 *   and 20 units in front of where it now stands, each with the sound.
 */
export function evTeleport(world: TeleportWorld, line: Pick<Line, 'tag'>, side: LineSide, thing: Mobj): boolean {
  // Don't teleport missiles.
  if (thing.flags & MF_MISSILE) return false;

  // Don't teleport if hit back of line, so you can get out of teleporter.
  if (side === 1) return false;

  for (const sector of world.level.sectors) {
    if (sector.tag !== line.tag) continue;
    for (const m of world.thinkers) {
      if (!(m instanceof Mobj)) continue; // not a mobj
      if (m.type !== MT_TELEPORTMAN) continue; // not a teleportman
      if (m.subsector.sector !== sector) continue; // wrong sector

      const oldx = thing.x;
      const oldy = thing.y;
      const oldz = thing.z;

      if (!teleportMove(world, thing, m.x, m.y)) return false;

      thing.z = thing.floorz;
      if (thing.player) thing.player.viewz = (thing.z + thing.player.viewheight) | 0;

      // Spawn teleport fog at source and destination.
      startSound(world, spawnMobj(world, oldx, oldy, oldz, mobjinfo[MT_TFOG]!), 'telept');
      const an = m.angle >>> ANGLETOFINESHIFT;
      const fog = spawnMobj(world, (m.x + 20 * finecosine[an]!) | 0, (m.y + 20 * finesine[an]!) | 0, thing.z, mobjinfo[MT_TFOG]!);
      startSound(world, fog, 'telept');

      // Don't move for a bit.
      if (thing.player) thing.reactiontime = TELEPORT_FREEZE;

      thing.angle = m.angle;
      thing.momx = thing.momy = thing.momz = 0;
      return true;
    }
  }
  return false;
}
