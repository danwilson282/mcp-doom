// Ceilings: a sector's ceiling lowers or rises to a height picked from the
// sector or its neighbours; a crusher bounces between the two forever,
// hurting what's underneath. Our p_ceilng.c (ceiling_t, T_MoveCeiling,
// EV_DoCeiling, the activeceilings list).
import { startSound } from '../../audio/sounds';
import type { Line, Sector } from '../../map/types';
import { FRACUNIT } from '../../math/fixed';
import type { World } from '../spawn';
import { Thinker } from '../thinkers';
import type { DoorWorld } from './doors';
import { movePlane } from './movePlane';
import { findHighestCeilingSurrounding, sectorsWithTag } from './sectorUtils';

/** A ceiling's speed (p_spec.h): 1 map unit a tic. The fast crusher goes twice that. */
export const CEILSPEED = FRACUNIT;
/** How many ceilings can be filed as active at once (p_spec.h): 30. */
export const MAXCEILINGS = 30;

/** What a ceiling does (`ceiling_e`). */
export type CeilingType =
  /** Down to the floor, and stay. */
  | 'lowerToFloor'
  /** Up to the highest ceiling around, and stay. */
  | 'raiseToHighest'
  /** Down to 8 above the floor, and stay. (Despite the name, see `evDoCeiling`.) */
  | 'lowerAndCrush'
  /** Down to 8 above the floor, crushing, back up to where it started; forever. */
  | 'crushAndRaise'
  /** `crushAndRaise` at twice the speed, and it doesn't slow down on things. */
  | 'fastCrushAndRaise'
  /** `crushAndRaise`, but it only clanks at the ends instead of grinding. */
  | 'silentCrushAndRaise';

/** What a ceiling needs from the world: what any mover needs, and the active list to file itself in. */
export type CeilingWorld = DoorWorld & Pick<World, 'activeceilings'>;

/**
 * A ceiling at work on one sector: our `ceiling_t` and its thinker function
 * `T_MoveCeiling` (p_ceilng.c). Filed in the sector's `specialdata` and in
 * `activeceilings` while it runs.
 */
export class Ceiling extends Thinker {
  /** Where it stops going down (fixed). */
  bottomheight = 0;
  /** Where it stops going up (fixed). */
  topheight = 0;
  /** Map units a tic (fixed). */
  speed = CEILSPEED;
  /** Keeps squeezing things in its way, and hurts them. */
  crush = false;
  /** 1 up, −1 down; 0 stopped by a line (in stasis). */
  direction: 1 | 0 | -1 = -1;
  /** Which way it was going when it was stopped: where a restart sends it. */
  olddirection: 1 | -1 = -1;
  /** The sector's tag when it started: what the lines that stop and restart crushers match. */
  tag: number;

  constructor(
    private readonly world: CeilingWorld,
    readonly sector: Sector,
    readonly type: CeilingType,
  ) {
    super();
    this.tag = sector.tag;
  }

  /** One tic: `T_MoveCeiling`. */
  override think(): void {
    switch (this.direction) {
      case 0:
        break; // in stasis

      case 1: {
        // Going up never crushes: it can only make more room.
        const res = movePlane(this.world, this.sector, this.speed, this.topheight, false, 'ceiling', 1);
        this.grind();
        if (res === 'pastdest') {
          switch (this.type) {
            case 'raiseToHighest':
              removeActiveCeiling(this.world, this);
              break;
            case 'silentCrushAndRaise':
            case 'fastCrushAndRaise':
            case 'crushAndRaise':
              this.clank();
              this.direction = -1;
              break;
            default:
              break;
          }
        }
        break;
      }

      case -1: {
        const res = movePlane(this.world, this.sector, this.speed, this.bottomheight, this.crush, 'ceiling', -1);
        this.grind();
        if (res === 'pastdest') {
          switch (this.type) {
            case 'silentCrushAndRaise':
            case 'crushAndRaise':
              this.clank();
              this.speed = CEILSPEED; // back to full speed for the way up
              this.direction = 1;
              break;
            case 'fastCrushAndRaise':
              this.direction = 1;
              break;
            case 'lowerAndCrush':
            case 'lowerToFloor':
              removeActiveCeiling(this.world, this);
              break;
            default:
              break;
          }
        } else if (res === 'crushed') {
          // Something's in the way: grind through it slowly. (The fast one doesn't.)
          switch (this.type) {
            case 'silentCrushAndRaise':
            case 'crushAndRaise':
            case 'lowerAndCrush':
              this.speed = CEILSPEED / 8;
              break;
            default:
              break;
          }
        }
        break;
      }
    }
  }

  /** The sound of moving, every 8 tics. Not the silent crusher's. */
  private grind(): void {
    if (this.type !== 'silentCrushAndRaise' && !(this.world.leveltime & 7)) startSound(this.world, this.sector.soundorg, 'stnmov');
  }

  /** The silent crusher's only sound, at each end. */
  private clank(): void {
    if (this.type === 'silentCrushAndRaise') startSound(this.world, this.sector.soundorg, 'pstop');
  }
}

/**
 * Starts a ceiling of `type` on every sector tagged like `line` that isn't
 * already moving. Returns true if it started at least one. Our
 * `EV_DoCeiling` (p_ceilng.c).
 *
 * A crush-and-raise line first restarts any stopped ceiling with its tag
 * (`activateInStasisCeiling`). That ceiling's sector is still busy, so no
 * new ceiling starts there: using the line again carries on the old one.
 *
 * VANILLA QUIRK: `lowerAndCrush` (lines 44 and 72, "ceiling crush") never
 * sets `crush`: it comes down to 8 above the floor, slows on a thing like a
 * crusher, but stops on it instead of hurting it.
 */
export function evDoCeiling(world: CeilingWorld, line: Pick<Line, 'tag'>, type: CeilingType): boolean {
  // Reactivate in-stasis ceilings... for certain types.
  if (type === 'fastCrushAndRaise' || type === 'silentCrushAndRaise' || type === 'crushAndRaise') {
    activateInStasisCeiling(world, line);
  }

  let rtn = false;
  for (const sec of sectorsWithTag(world.level.sectors, line.tag)) {
    if (sec.specialdata) continue;
    rtn = true;
    const ceiling = new Ceiling(world, sec, type);
    world.thinkers.add(ceiling);
    sec.specialdata = ceiling;

    switch (type) {
      case 'fastCrushAndRaise':
        ceiling.crush = true;
        ceiling.topheight = sec.ceilingheight;
        ceiling.bottomheight = (sec.floorheight + 8 * FRACUNIT) | 0;
        ceiling.direction = -1;
        ceiling.speed = CEILSPEED * 2;
        break;

      case 'silentCrushAndRaise':
      case 'crushAndRaise':
      case 'lowerAndCrush':
      case 'lowerToFloor':
        if (type === 'silentCrushAndRaise' || type === 'crushAndRaise') {
          ceiling.crush = true;
          ceiling.topheight = sec.ceilingheight;
        }
        ceiling.bottomheight = sec.floorheight;
        if (type !== 'lowerToFloor') ceiling.bottomheight = (ceiling.bottomheight + 8 * FRACUNIT) | 0;
        ceiling.direction = -1;
        ceiling.speed = CEILSPEED;
        break;

      case 'raiseToHighest':
        ceiling.topheight = findHighestCeilingSurrounding(sec);
        ceiling.direction = 1;
        ceiling.speed = CEILSPEED;
        break;
    }
    addActiveCeiling(world, ceiling);
  }
  return rtn;
}

/**
 * Files `ceiling` in the first free slot of `activeceilings`. Our
 * `P_AddActiveCeiling`.
 *
 * VANILLA QUIRK: with all 30 slots taken, the ceiling isn't filed, and
 * nothing says so: it still moves, but no line can stop or restart it.
 */
function addActiveCeiling(world: CeilingWorld, ceiling: Ceiling): void {
  const slot = world.activeceilings.indexOf(null);
  if (slot >= 0) world.activeceilings[slot] = ceiling;
}

/** Done: free the sector, leave the thinker list and the active list. Our `P_RemoveActiveCeiling`. */
function removeActiveCeiling(world: CeilingWorld, ceiling: Ceiling): void {
  ceiling.sector.specialdata = null;
  ceiling.removed = true;
  const slot = world.activeceilings.indexOf(ceiling);
  if (slot >= 0) world.activeceilings[slot] = null;
}

/**
 * Restarts every stopped ceiling tagged like `line`, the way it was going.
 * Our `P_ActivateInStasisCeiling` (p_ceilng.c). Vanilla also hands the
 * thinker its function back; ours never lost it (a ceiling at direction 0
 * does nothing).
 */
export function activateInStasisCeiling(world: CeilingWorld, line: Pick<Line, 'tag'>): void {
  for (const ceiling of world.activeceilings) {
    if (ceiling && ceiling.tag === line.tag && ceiling.direction === 0) {
      ceiling.direction = ceiling.olddirection;
    }
  }
}

/**
 * Stops every moving ceiling tagged like `line` where it is, remembering
 * which way it was going. Returns true if it stopped at least one. Our
 * `EV_CeilingCrushStop` (p_ceilng.c): lines 57 and 74. The ceiling keeps
 * its sector (`specialdata`), so nothing else can move it while it waits.
 *
 * VANILLA QUIRK: it stops any active ceiling with the tag, not just
 * crushers. A stopped `lowerToFloor` stays stopped until a crush-and-raise
 * line with the same tag restarts it.
 */
export function evCeilingCrushStop(world: CeilingWorld, line: Pick<Line, 'tag'>): boolean {
  let rtn = false;
  for (const ceiling of world.activeceilings) {
    if (ceiling && ceiling.tag === line.tag && ceiling.direction !== 0) {
      ceiling.olddirection = ceiling.direction;
      ceiling.direction = 0; // in-stasis
      rtn = true;
    }
  }
  return rtn;
}
