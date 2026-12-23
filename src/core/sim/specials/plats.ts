// Lifts: a sector whose floor sinks to the floor next to it, waits and
// rises back. Our p_plats.c (plat_t, T_PlatRaise, EV_DoPlat).
import { type SfxName, startSound } from '../../audio/sounds';
import type { Line, Sector } from '../../map/types';
import { FRACUNIT } from '../../math/fixed';
import type { World } from '../spawn';
import { Thinker } from '../thinkers';
import type { DoorWorld } from './doors';
import { movePlane } from './movePlane';
import { findHighestFloorSurrounding, findLowestFloorSurrounding, findNextHighestFloor, sectorsWithTag } from './sectorUtils';

/** A lift's base speed (p_spec.h): 1 map unit a tic. Lifts use 4 times this; blazing ones 8. */
export const PLATSPEED = FRACUNIT;
/** How long a lift waits at the bottom (p_spec.h), in seconds: 3, so 105 tics. */
export const PLATWAIT = 3;
/** How many lifts can be filed as active at once (p_spec.h): 30. */
export const MAXPLATS = 30;

/** What a lift does (`plattype_e`), the ones built so far. */
export type PlatType =
  /** Down to the lowest floor around, wait, back up, done ("DWUS"). */
  | 'downWaitUpStay'
  /** `downWaitUpStay`, twice as fast. */
  | 'blazeDWUS'
  /** Between the lowest and highest floors around, waiting at each end; forever. */
  | 'perpetualRaise'
  /** Up by an amount, taking the flat of the switch's room. */
  | 'raiseAndChange'
  /** Up to the next floor up, taking the flat of the switch's room and clearing the sector's special. */
  | 'raiseToNearestAndChange';

/** Where a lift is in its run (`plat_e`): `inStasis` is stopped by a line. */
export type PlatStatus = 'up' | 'down' | 'waiting' | 'inStasis';

/** `plat_e` in vanilla's order: `P_Random() & 1` picks a perpetual lift's first move from the first two. */
const PLAT_E: readonly PlatStatus[] = ['up', 'down', 'waiting', 'inStasis'];

/** What a lift needs from the world: what any mover needs, and the active list to file itself in. */
export type PlatWorld = DoorWorld & Pick<World, 'activeplats'>;

/**
 * A lift at work on one sector's floor: our `plat_t` and its thinker
 * function `T_PlatRaise` (p_plats.c). Filed in the sector's `specialdata`
 * and in `activeplats` while it runs.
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
  /** What it was doing when a line stopped it: where a restart picks up. */
  oldstatus: PlatStatus = 'down';
  /** Keeps squeezing things in its way. No lift built so far does. */
  crush = false;
  /** The tag of the line that started it: what the lines that stop and restart lifts match. */
  tag = 0;

  constructor(
    private readonly world: PlatWorld,
    readonly sector: Sector,
    readonly type: PlatType,
  ) {
    super();
  }

  /** One tic: `T_PlatRaise`. */
  override think(): void {
    switch (this.status) {
      case 'up': {
        const res = movePlane(this.world, this.sector, this.speed, this.high, this.crush, 'floor', 1);
        // These two grind on the way instead of clunking at the start.
        if ((this.type === 'raiseAndChange' || this.type === 'raiseToNearestAndChange') && !(this.world.leveltime & 7)) this.sound('stnmov');
        if (res === 'crushed' && !this.crush) {
          // Something doesn't fit under the ceiling: back down, and wait there again.
          this.count = this.wait;
          this.status = 'down';
          this.sound('pstart');
        } else if (res === 'pastdest') {
          // At the top: wait there. A one-trip lift is done instead.
          this.count = this.wait;
          this.status = 'waiting';
          this.sound('pstop');
          if (this.type !== 'perpetualRaise') removeActivePlat(this.world, this);
        }
        break;
      }

      case 'down': {
        const res = movePlane(this.world, this.sector, this.speed, this.low, false, 'floor', -1);
        if (res === 'pastdest') {
          this.count = this.wait;
          this.status = 'waiting';
          this.sound('pstop');
        }
        break;
      }

      case 'waiting':
        if (!--this.count) {
          // Go whichever way it didn't just come from.
          this.status = this.sector.floorheight === this.low ? 'up' : 'down';
          this.sound('pstart');
        }
        break;

      case 'inStasis':
        break;
    }
  }

  /** Makes a noise, from the middle of the sector. */
  sound(sfx: SfxName): void {
    startSound(this.world, this.sector.soundorg, sfx);
  }
}

/**
 * Starts a lift of `type` on every sector tagged like `line` that isn't
 * already moving: what a switch or a walk-over line does. Returns true if
 * it started at least one. Our `EV_DoPlat` (p_plats.c).
 *
 * A perpetual-lift line first restarts any stopped lift with its tag
 * (`activateInStasis`). That lift's sector is still busy, so no new lift
 * starts there: using the line again carries on the old one.
 *
 * The raise-and-change lifts take the floor flat of the line's front sector
 * (the room the switch is in) at once, and rise by `amount` map units
 * (`raiseAndChange`) or to the next floor up. They're how a walkway rises
 * out of a slime pool: the "nearest" one clears the sector's special, so
 * the pool stops hurting.
 *
 * VANILLA QUIRK: they set no `low` (vanilla leaves whatever was in memory;
 * ours is the starting floor) and a wait of 0. Blocked on the way up, one
 * goes back down to `low`, then waits with a count that `--count` takes
 * from 0 to −1, never to 0 again: it sits there for good, and no other
 * special can move that floor.
 */
export function evDoPlat(world: PlatWorld, line: Pick<Line, 'tag' | 'frontsector'>, type: PlatType, amount = 0): boolean {
  // Activate all <type> plats that are in_stasis.
  if (type === 'perpetualRaise') activateInStasis(world, line);

  let rtn = false;
  for (const sec of sectorsWithTag(world.level.sectors, line.tag)) {
    if (sec.specialdata) continue;
    rtn = true;
    const plat = new Plat(world, sec, type);
    world.thinkers.add(plat);
    sec.specialdata = plat;

    plat.tag = line.tag;
    switch (type) {
      case 'downWaitUpStay':
      case 'blazeDWUS':
        plat.speed = type === 'blazeDWUS' ? PLATSPEED * 8 : PLATSPEED * 4;
        plat.low = findLowestFloorSurrounding(sec);
        if (plat.low > sec.floorheight) plat.low = sec.floorheight;
        plat.high = sec.floorheight;
        plat.wait = 35 * PLATWAIT;
        plat.status = 'down';
        plat.sound('pstart');
        break;

      case 'perpetualRaise':
        plat.speed = PLATSPEED;
        plat.low = findLowestFloorSurrounding(sec);
        if (plat.low > sec.floorheight) plat.low = sec.floorheight;
        plat.high = findHighestFloorSurrounding(sec);
        if (plat.high < sec.floorheight) plat.high = sec.floorheight;
        plat.wait = 35 * PLATWAIT;
        // Up or down, by the dice: a roll the demo must replay identically.
        plat.status = PLAT_E[world.rng.pRandom() & 1]!;
        plat.sound('pstart');
        break;

      case 'raiseToNearestAndChange':
      case 'raiseAndChange':
        plat.speed = PLATSPEED / 2;
        sec.floorpic = line.frontsector.floorpic;
        plat.high =
          type === 'raiseAndChange' ? (sec.floorheight + amount * FRACUNIT) | 0 : findNextHighestFloor(sec, sec.floorheight);
        plat.low = sec.floorheight;
        plat.wait = 0;
        plat.status = 'up';
        plat.sound('stnmov');
        // NO MORE DAMAGE, IF APPLICABLE (vanilla's comment)
        if (type === 'raiseToNearestAndChange') sec.special = 0;
        break;
    }
    addActivePlat(world, plat);
  }
  return rtn;
}

/**
 * Restarts every stopped lift tagged like `line`, doing what it was doing.
 * Our `P_ActivateInStasis` (p_plats.c). Vanilla also hands the thinker its
 * function back; ours never lost it (a lift `inStasis` does nothing).
 */
export function activateInStasis(world: PlatWorld, line: Pick<Line, 'tag'>): void {
  for (const plat of world.activeplats) {
    if (plat && plat.tag === line.tag && plat.status === 'inStasis') plat.status = plat.oldstatus;
  }
}

/**
 * Stops every running lift tagged like `line` where it is, remembering what
 * it was doing. Our `EV_StopPlat` (p_plats.c): lines 54 and 89. The lift
 * keeps its sector (`specialdata`), so nothing else can move that floor
 * while it waits.
 *
 * VANILLA QUIRK: it stops any active lift with the tag, not just perpetual
 * ones. A stopped one-trip lift stays stopped until a perpetual-lift line
 * with the same tag restarts it.
 */
export function evStopPlat(world: PlatWorld, line: Pick<Line, 'tag'>): void {
  for (const plat of world.activeplats) {
    if (plat && plat.status !== 'inStasis' && plat.tag === line.tag) {
      plat.oldstatus = plat.status;
      plat.status = 'inStasis';
    }
  }
}

/**
 * Files `plat` in the first free slot of `activeplats`. Our
 * `P_AddActivePlat`. Unlike a ceiling (which just goes unfiled), a lift
 * with nowhere to go is vanilla's fatal error.
 */
function addActivePlat(world: PlatWorld, plat: Plat): void {
  const slot = world.activeplats.indexOf(null);
  if (slot < 0) throw new Error('P_AddActivePlat: no more plats!');
  world.activeplats[slot] = plat;
}

/** Done: free the sector, leave the thinker list and the active list. Our `P_RemoveActivePlat`. */
function removeActivePlat(world: PlatWorld, plat: Plat): void {
  const slot = world.activeplats.indexOf(plat);
  if (slot < 0) throw new Error("P_RemoveActivePlat: can't find plat!");
  plat.sector.specialdata = null;
  plat.removed = true;
  world.activeplats[slot] = null;
}
