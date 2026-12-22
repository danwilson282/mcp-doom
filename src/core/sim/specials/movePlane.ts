// Moving a floor or a ceiling one tic's worth. Our T_MovePlane (p_floor.c),
// shared by doors, lifts, floors and ceilings.
import type { Sector } from '../../map/types';
import { changeSector, type CrushWorld } from '../map';

/** What a tic of movement did (`result_e`). */
export type MoveResult =
  /** Moved by `speed`, not there yet. */
  | 'ok'
  /** Something shootable doesn't fit. Unless crushing, the plane didn't move. */
  | 'crushed'
  /** Got to the destination (or would have, if something hadn't been in the way of the last step). */
  | 'pastdest';

/** Which of a sector's two planes. Vanilla passes 0 for the floor and 1 for the ceiling. */
export type Plane = 'floor' | 'ceiling';

/**
 * Moves `sector`'s floor or ceiling `speed` (fixed) towards `dest` in
 * `direction` (1 up, −1 down), never past it, then re-fits the things
 * there (`changeSector`). Our `T_MovePlane` (p_floor.c), which writes its
 * four cases out in full; they differ only in which moves may squeeze.
 *
 * If a shootable thing no longer fits:
 * - a plane moving away from things (a floor going down) puts itself back
 *   and says `crushed`;
 * - one moving into things (a floor going up, a ceiling going down) does the
 *   same, unless `crush` is set: a crusher keeps squeezing and says `crushed`;
 * - a ceiling going up ignores it (it can only make more room).
 *
 * The last step snaps to `dest` and says `pastdest`. If that step doesn't
 * fit, it's undone, and it still says `pastdest`.
 *
 * Every re-fit is told `crush`, so a crusher hurts what it squeezes
 * (`changeSector`), even on a step it then undoes.
 *
 * VANILLA QUIRK: a crusher's blocked last step re-fits twice in the same
 * tic (once moved, once put back), so on a biting tic it hurts twice:
 * 20 damage and two sprays of blood.
 */
export function movePlane(
  world: CrushWorld,
  sector: Sector,
  speed: number,
  dest: number,
  crush: boolean,
  plane: Plane,
  direction: 1 | -1,
): MoveResult {
  const key = plane === 'floor' ? 'floorheight' : 'ceilingheight';
  const lastpos = sector[key];
  const next = direction === 1 ? (lastpos + speed) | 0 : (lastpos - speed) | 0;
  const putBack = (): void => {
    sector[key] = lastpos;
    changeSector(world, sector, crush);
  };

  if (direction === 1 ? next > dest : next < dest) {
    sector[key] = dest;
    // VANILLA QUIRK: the comment `//return crushed;` in each case: a blocked
    // last step is undone, but the mover is told it arrived. A door then
    // ends its run (and its thinker) a step short of closed.
    if (changeSector(world, sector, crush)) putBack();
    return 'pastdest';
  }

  sector[key] = next;
  if (!changeSector(world, sector, crush)) return 'ok';
  if (plane === 'ceiling' && direction === 1) return 'ok'; // vanilla: "UNUSED"
  const squeezing = plane === 'ceiling' || direction === 1;
  if (!(crush && squeezing)) putBack();
  return 'crushed';
}
