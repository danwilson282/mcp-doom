// Lifts: a sector whose floor sinks to the floor next to it, waits and
// rises back. Our p_plats.c (plat_t, T_PlatRaise, EV_DoPlat).
//
// Not built yet (Lesson 38c): the lifts that raise and change their floor
// texture, perpetual lifts and stopping them (`activeplats`, stasis), and
// the lift sounds (Lesson 53).
import type { Line, Sector } from '../../map/types';
import { FRACUNIT } from '../../math/fixed';
import { Thinker } from '../thinkers';
import type { DoorWorld } from './doors';
import { movePlane } from './movePlane';
import { findLowestFloorSurrounding, sectorsWithTag } from './sectorUtils';

/** A lift's base speed (p_spec.h): 1 map unit a tic. Lifts use 4 times this; blazing ones 8. */
export const PLATSPEED = FRACUNIT;
/** How long a lift waits at the bottom (p_spec.h), in seconds: 3, so 105 tics. */
export const PLATWAIT = 3;

/** What a lift does (`plattype_e`), the ones built so far. */
export type PlatType =
  /** Down to the lowest floor around, wait, back up, done ("DWUS"). */
  | 'downWaitUpStay'
  /** `downWaitUpStay`, twice as fast. */
  | 'blazeDWUS';

/** Where a lift is in its run (`plat_e`). Vanilla's fourth, `in_stasis`, comes with stopping lifts (Lesson 38c). */
export type PlatStatus = 'up' | 'down' | 'waiting';

/**
 * A lift at work on one sector's floor: our `plat_t` and its thinker
 * function `T_PlatRaise` (p_plats.c). Filed in the sector's `specialdata`
 * while it runs, like a door.
 */
export class Plat extends Thinker {
  /** Map units a tic (fixed). */
  speed = PLATSPEED * 4;
  /** The bottom of the run (fixed). */
  low = 0;
  /** The top of the run (fixed): where the floor started. */
  high = 0;
  /** Tics to wait at the bottom. */
  wait = 35 * PLATWAIT;
  /** Tics left of the wait, counting down while `status` is `waiting`. */
  count = 0;
  status: PlatStatus = 'down';
  /** Keeps squeezing things in its way. No lift built so far does. */
  crush = false;

  constructor(
    private readonly level: DoorWorld['level'],
    readonly sector: Sector,
    readonly type: PlatType,
  ) {
    super();
  }

  /** One tic: `T_PlatRaise`. */
  override think(): void {
    switch (this.status) {
      case 'up': {
        const res = movePlane(this.level, this.sector, this.speed, this.high, this.crush, 'floor', 1);
        if (res === 'crushed' && !this.crush) {
          // Something doesn't fit under the ceiling: back down, and wait there again.
          this.count = this.wait;
          this.status = 'down';
        } else if (res === 'pastdest') {
          // Back at the top. (Vanilla sets a wait here too, then removes the lift.)
          this.count = this.wait;
          this.status = 'waiting';
          this.finish();
        }
        break;
      }

      case 'down': {
        const res = movePlane(this.level, this.sector, this.speed, this.low, false, 'floor', -1);
        if (res === 'pastdest') {
          this.count = this.wait;
          this.status = 'waiting';
        }
        break;
      }

      case 'waiting':
        if (!--this.count) {
          // Go whichever way it didn't just come from.
          this.status = this.sector.floorheight === this.low ? 'up' : 'down';
        }
        break;
    }
  }

  /** Done: free the sector and leave the thinker list (`P_RemoveActivePlat`). */
  private finish(): void {
    this.sector.specialdata = null;
    this.removed = true;
  }
}

/**
 * Starts a lift of `type` on every sector tagged like `line` that isn't
 * already moving: what a switch or a walk-over line does. Returns true if
 * it started at least one. Our `EV_DoPlat` (p_plats.c); its `amount`
 * argument only matters for the raise-by-amount lifts (Lesson 38c).
 */
export function evDoPlat(world: DoorWorld, line: Pick<Line, 'tag'>, type: PlatType): boolean {
  let rtn = false;
  for (const sec of sectorsWithTag(world.level.sectors, line.tag)) {
    if (sec.specialdata) continue;
    rtn = true;
    const plat = new Plat(world.level, sec, type);
    world.thinkers.add(plat);
    sec.specialdata = plat;

    plat.speed = type === 'blazeDWUS' ? PLATSPEED * 8 : PLATSPEED * 4;
    plat.low = findLowestFloorSurrounding(sec);
    if (plat.low > sec.floorheight) plat.low = sec.floorheight;
    plat.high = sec.floorheight;
    plat.wait = 35 * PLATWAIT;
    plat.status = 'down';
  }
  return rtn;
}
