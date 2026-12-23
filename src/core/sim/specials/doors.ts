// Doors: a sector whose ceiling rises off its floor, waits and comes back
// down. Our p_doors.c (vldoor_t, T_VerticalDoor, EV_DoDoor, EV_VerticalDoor).
//
// Also the timed doors that sector specials start when the level loads
// (P_SpawnDoorCloseIn30, P_SpawnDoorRaiseIn5Mins).
//
// Locked doors check the player's keys first (EV_VerticalDoor's switch,
// EV_DoLockedDoor).
//
// Walk-over door lines are in crossing.ts.
import { startSound } from '../../audio/sounds';
import type { Line, Sector } from '../../map/types';
import { FRACUNIT } from '../../math/fixed';
import { type CardType, it_bluecard, it_blueskull, it_redcard, it_redskull, it_yellowcard, it_yellowskull } from '../items';
import type { CrushWorld } from '../map';
import type { Mobj } from '../Mobj';
import type { Player } from '../player';
import { Thinker } from '../thinkers';
import { movePlane } from './movePlane';
import { findLowestCeilingSurrounding, sectorsWithTag } from './sectorUtils';

/** How far a door moves each tic (p_spec.h): 2 map units. A blazing door goes 4 times as fast. */
export const VDOORSPEED = 2 * FRACUNIT;
/** How long a door waits open before closing (p_spec.h): 150 tics, about 4.3 seconds. */
export const VDOORWAIT = 150;
/** The timed doors' long waits, in tics: 30 seconds and 5 minutes. */
const THIRTY_SECONDS = 30 * 35;
const FIVE_MINUTES = 5 * 60 * 35;

/** What a door does (`vldoor_e`). */
export type DoorType =
  /** Open, wait, close. */
  | 'normal'
  /** Close and stay closed. */
  | 'close'
  /** Open and stay open. */
  | 'open'
  /** Close, wait 30 seconds, open and stay open (lines 16, 76). */
  | 'close30ThenOpen'
  /** Wait 5 minutes, then become a `normal` door, already opening (sector 14). */
  | 'raiseIn5Mins'
  /** `normal`, four times as fast. */
  | 'blazeRaise'
  | 'blazeOpen'
  | 'blazeClose';

/**
 * What a door (or any mover) needs from the world: the level it moves, the
 * thinker list it joins, and what crushing needs (the clock and the dice).
 */
export type DoorWorld = CrushWorld;

/**
 * A door at work on one sector's ceiling: our `vldoor_t` and its thinker
 * function `T_VerticalDoor` (p_doors.c). It's filed in the sector's
 * `specialdata` while it runs, and takes itself out when it's done.
 */
export class VerticalDoor extends Thinker {
  /** Where the ceiling stops going up (fixed): 4 below the lowest ceiling around. */
  topheight = 0;
  /** Map units a tic (fixed). */
  speed = VDOORSPEED;
  /** 1 up, 0 waiting (open, or shut for `close30ThenOpen`), −1 down, 2 the first wait of `raiseIn5Mins`. */
  direction: 1 | 0 | -1 | 2 = 1;
  /** Tics to wait at the top. */
  topwait = VDOORWAIT;
  /** Tics left of the wait, counting down while `direction` is 0. */
  topcountdown = 0;

  constructor(
    private readonly world: DoorWorld,
    readonly sector: Sector,
    public type: DoorType,
  ) {
    super();
  }

  /** One tic: `T_VerticalDoor`. */
  override think(): void {
    switch (this.direction) {
      case 0:
        // Waiting: at the top, or shut for 30 seconds.
        if (!--this.topcountdown) {
          // Time to go back down (`open` doors never wait), or back up.
          if (this.type === 'blazeRaise' || this.type === 'normal') this.go(-1);
          else if (this.type === 'close30ThenOpen') this.go(1);
        }
        break;

      case 2:
        // Initial wait: five minutes, then an ordinary door, opening.
        if (!--this.topcountdown && this.type === 'raiseIn5Mins') {
          this.type = 'normal';
          this.go(1);
        }
        break;

      case -1: {
        const res = movePlane(this.world, this.sector, this.speed, this.sector.floorheight, false, 'ceiling', -1);
        if (res === 'pastdest') {
          // Closed.
          if (this.type === 'blazeRaise' || this.type === 'blazeClose' || this.type === 'normal' || this.type === 'close') {
            this.finish();
            // VANILLA QUIRK: a blazing door has already made this sound, as it started down.
            if (this.blazing) startSound(this.world, this.sector.soundorg, 'bdcls');
          } else if (this.type === 'close30ThenOpen') {
            // Shut: stay shut for 30 seconds.
            this.direction = 0;
            this.topcountdown = THIRTY_SECONDS;
          }
        } else if (res === 'crushed') {
          // Something's in the way: back up, unless it's a door that only closes.
          if (this.type !== 'blazeClose' && this.type !== 'close') {
            this.direction = 1;
            startSound(this.world, this.sector.soundorg, 'doropn'); // blazing or not
          }
        }
        break;
      }

      case 1: {
        const res = movePlane(this.world, this.sector, this.speed, this.topheight, false, 'ceiling', 1);
        if (res === 'pastdest') {
          if (this.type === 'blazeRaise' || this.type === 'normal') {
            // Wait at the top.
            this.direction = 0;
            this.topcountdown = this.topwait;
          } else if (this.type === 'close30ThenOpen' || this.type === 'blazeOpen' || this.type === 'open') {
            // Done: the door stays open.
            this.finish();
          }
        }
        break;
      }
    }
  }

  private get blazing(): boolean {
    return this.type === 'blazeRaise' || this.type === 'blazeClose' || this.type === 'blazeOpen';
  }

  /** Starts up (1) or down (−1) after a wait, with the sound for it. */
  private go(direction: 1 | -1): void {
    this.direction = direction;
    startSound(this.world, this.sector.soundorg, direction === 1 ? 'doropn' : this.blazing ? 'bdcls' : 'dorcls');
  }

  /** Done: free the sector for the next mover and leave the thinker list (`P_RemoveThinker`, which only marks). */
  private finish(): void {
    this.sector.specialdata = null;
    this.removed = true;
  }
}

/** Makes a door on `sector` and starts it: the `Z_Malloc` + `P_AddThinker` + `specialdata` lines both EV functions share. */
function newDoor(world: DoorWorld, sector: Sector, type: DoorType): VerticalDoor {
  const door = new VerticalDoor(world, sector, type);
  world.thinkers.add(door);
  sector.specialdata = door;
  return door;
}

/**
 * Starts a door of `type` on every sector tagged like `line` that isn't
 * already moving: what a switch or a walk-over line does. Returns true if
 * it started at least one (a switch only changes its texture then). Our
 * `EV_DoDoor` (p_doors.c).
 */
export function evDoDoor(world: DoorWorld, line: Pick<Line, 'tag'>, type: DoorType): boolean {
  let rtn = false;
  for (const sec of sectorsWithTag(world.level.sectors, line.tag)) {
    if (sec.specialdata) continue;
    rtn = true;
    const door = newDoor(world, sec, type);
    // Where it opens to. (Vanilla works it out for closing doors too: it's
    // the height a door reopens to if something gets in the way.)
    door.topheight = (findLowestCeilingSurrounding(sec) - 4 * FRACUNIT) | 0;
    const willMove = door.topheight !== sec.ceilingheight; // a door already open to the top opens silently
    switch (type) {
      case 'blazeClose':
        startSound(world, sec.soundorg, 'bdcls');
        door.direction = -1;
        door.speed = VDOORSPEED * 4;
        break;
      case 'close':
        startSound(world, sec.soundorg, 'dorcls');
        door.direction = -1;
        break;
      case 'close30ThenOpen':
        // It reopens to where its ceiling is now.
        door.topheight = sec.ceilingheight;
        startSound(world, sec.soundorg, 'dorcls');
        door.direction = -1;
        break;
      case 'blazeRaise':
      case 'blazeOpen':
        if (willMove) startSound(world, sec.soundorg, 'bdopn');
        door.direction = 1;
        door.speed = VDOORSPEED * 4;
        break;
      case 'normal':
      case 'open':
        if (willMove) startSound(world, sec.soundorg, 'doropn');
        door.direction = 1;
        break;
      case 'raiseIn5Mins':
        // Only sector 14 starts one (`spawnDoorRaiseIn5Mins`); vanilla's
        // EV_DoDoor leaves it without a direction, so it never moves.
        break;
    }
  }
  return rtn;
}

/**
 * Sector special 10, at level start: the door (built open) waits 30
 * seconds, then closes and stays closed. Our `P_SpawnDoorCloseIn30`
 * (p_doors.c): just a `normal` door already waiting at the top.
 *
 * VANILLA QUIRK: vanilla never sets this door's `topheight` or `topwait`
 * (they're whatever was in the memory it got), and needs them only if the
 * door is blocked while closing and goes back up. Ours goes back up to
 * where it started and waits VDOORWAIT.
 */
export function spawnDoorCloseIn30(world: DoorWorld, sec: Sector): void {
  const door = newDoor(world, sec, 'normal');
  sec.special = 0;
  door.direction = 0;
  door.topheight = sec.ceilingheight;
  door.topcountdown = THIRTY_SECONDS;
}

/**
 * Sector special 14, at level start: the door (built shut) waits 5
 * minutes, then opens, waits and closes like a `normal` door. Our
 * `P_SpawnDoorRaiseIn5Mins` (p_doors.c).
 */
export function spawnDoorRaiseIn5Mins(world: DoorWorld, sec: Sector): void {
  const door = newDoor(world, sec, 'raiseIn5Mins');
  sec.special = 0;
  door.direction = 2;
  door.topheight = (findLowestCeilingSurrounding(sec) - 4 * FRACUNIT) | 0;
  door.topcountdown = FIVE_MINUTES;
}

/** A lock's colour: the card and the skull that open it. */
interface Lock {
  readonly colour: 'blue' | 'yellow' | 'red';
  readonly card: CardType;
  readonly skull: CardType;
}

const BLUE: Lock = { colour: 'blue', card: it_bluecard, skull: it_blueskull };
const YELLOW: Lock = { colour: 'yellow', card: it_yellowcard, skull: it_yellowskull };
const RED: Lock = { colour: 'red', card: it_redcard, skull: it_redskull };

/** The manual locked doors (`EV_VerticalDoor`): 26–28 open, wait, close; 32–34 stay open. */
const DOOR_LOCKS: ReadonlyMap<number, Lock> = new Map([
  [26, BLUE],
  [32, BLUE],
  [27, YELLOW],
  [34, YELLOW],
  [28, RED],
  [33, RED],
]);

/**
 * Whether `player` may get past `lock`: either key of its colour will do.
 * If not, the player is told (`message`, `what` being "open this door" or
 * "activate this object"), and grunts.
 * A monster (no player) never has a key.
 */
function unlocks(world: DoorWorld, player: Player | null, lock: Lock, what: string): boolean {
  if (!player) return false;
  if (player.cards[lock.card] || player.cards[lock.skull]) return true;
  player.message = `You need a ${lock.colour} key to ${what}`;
  startSound(world, null, 'oof');
  return false;
}

/** The locked switches (`EV_DoLockedDoor`): 99, 134, 136 can be used again (SR); 133, 135, 137 once (S1). */
const SWITCH_LOCKS: ReadonlyMap<number, Lock> = new Map([
  [99, BLUE],
  [133, BLUE],
  [134, RED],
  [135, RED],
  [136, YELLOW],
  [137, YELLOW],
]);

/**
 * A locked switch: if `thing` is a player holding the card or skull key of
 * `line`'s colour, starts doors of `type` on the tagged sectors
 * (`evDoDoor`) and returns whether any started; otherwise false, and the
 * player is told what they need. Our `EV_DoLockedDoor` (p_doors.c).
 */
export function evDoLockedDoor(world: DoorWorld, line: Line, type: DoorType, thing: Mobj): boolean {
  const lock = SWITCH_LOCKS.get(line.special);
  if (!thing.player) return false;
  if (lock && !unlocks(world, thing.player, lock, 'activate this object')) return false;
  return evDoDoor(world, line, type);
}

/** Manual door specials whose door, used again, turns round (`open` doors are used up instead). */
const RAISE_DOORS = new Set([1, 26, 27, 28, 117]);

/**
 * `thing` used the door `line` itself (the line's front): opens the sector
 * behind it, or turns round the door already moving there. Our
 * `EV_VerticalDoor` (p_doors.c).
 *
 * - 1 (and the key doors 26–28): open, wait, close. Used again while
 *   closing, it reopens; used by a player while opening or waiting, it
 *   closes at once (monsters never close doors).
 * - 31 (and 32–34): open and stay open; the line's special is cleared, so
 *   it can't be used again.
 * - 117, 118: the blazing versions of 1 and 31, four times as fast.
 *
 * - 26–28 and 32–34, the locked versions of 1 and 31 (blue, yellow, red;
 *   blue, red, yellow), do nothing unless `thing` is a player with the
 *   card or skull key of their colour. This is checked first, so without
 *   the key you can't turn a moving door round either.
 */
export function evVerticalDoor(world: DoorWorld, line: Line, thing: Mobj): void {
  // Check for locks.
  const lock = DOOR_LOCKS.get(line.special);
  if (lock && !unlocks(world, thing.player, lock, 'open this door')) return;

  // Only front sides can be used, so the door is the sector on the back.
  // (Vanilla reads `sides[-1]` for a one-sided line here; a map that puts a
  // door special on one is broken, so we just do nothing.)
  const sec = line.backsector;
  if (!sec) return;

  // If the sector already has a door moving it, turn that door round.
  if (sec.specialdata && RAISE_DOORS.has(line.special)) {
    // VANILLA QUIRK: vanilla assumes any mover is a door and writes its
    // direction (a lift would be bent out of shape). Only doors exist yet.
    const door = sec.specialdata;
    if (door instanceof VerticalDoor) {
      if (door.direction === -1) {
        door.direction = 1; // go back up
      } else if (thing.player) {
        door.direction = -1; // start going down immediately
      }
      // JDC: "bad guys never close doors"
    }
    return;
  }
  // VANILLA QUIRK: any other door special on a moving sector (31, 118 from
  // a second line) starts a second thinker on the same ceiling, and
  // `specialdata` only remembers the newest.

  startSound(world, sec.soundorg, line.special === 117 || line.special === 118 ? 'bdopn' : 'doropn');
  const door = newDoor(world, sec, 'normal');
  switch (line.special) {
    case 1:
    case 26:
    case 27:
    case 28:
      door.type = 'normal';
      break;
    case 31:
    case 32:
    case 33:
    case 34:
      door.type = 'open';
      line.special = 0;
      break;
    case 117:
      door.type = 'blazeRaise';
      door.speed = VDOORSPEED * 4;
      break;
    case 118:
      door.type = 'blazeOpen';
      line.special = 0;
      door.speed = VDOORSPEED * 4;
      break;
  }
  // Find the top of the movement range.
  door.topheight = (findLowestCeilingSurrounding(sec) - 4 * FRACUNIT) | 0;
}
