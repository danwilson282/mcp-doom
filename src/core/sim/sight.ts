// Line of sight: can one thing see another? Our P_CheckSight (p_sight.c).
//
// STAND-IN until Lesson 44: only the REJECT early-out is here. A "maybe"
// from REJECT is taken as a yes, so walls don't block sight yet. Lesson 44
// adds the real check: a walk through the BSP between the two, testing
// every line crossed against the top and bottom sight slopes.
import type { Level } from '../map/Level';
import { canPossiblySee } from '../map/loadReject';
import type { Mobj } from './Mobj';

/**
 * True if `t1` can see `t2`. No P_Random and no state touched, so swapping
 * in Lesson 44's full check changes only the answers, not the dice.
 */
export function checkSight(level: Pick<Level, 'sectors' | 'reject'>, t1: Mobj, t2: Mobj): boolean {
  // First check for trivial rejection: the node builder worked out which
  // sectors can never see each other.
  const s1 = level.sectors.indexOf(t1.subsector.sector);
  const s2 = level.sectors.indexOf(t2.subsector.sector);
  return canPossiblySee(level.reject, s1, s2);
}
