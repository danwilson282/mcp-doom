// Walking over a line: what a walk-over ("W") special does when something
// crosses it. Our P_CrossSpecialLine (p_spec.c), the door and lift rows so
// far. `tryMove` finds the crossings; `newWorld` points the level's
// `crossSpecialLine` hook here.
import type { Line } from '../../map/types';
import type { LineSide } from '../map';
import type { Mobj } from '../Mobj';
import { type DoorWorld, evDoDoor } from './doors';
import { evDoPlat } from './plats';

/**
 * Projectiles that never trigger lines, by `mobjtype_t` name: the player's
 * rockets, plasma and BFG balls, and imp, cacodemon and baron fireballs.
 *
 * VANILLA QUIRK: the list stops there. A mancubus or arachnotron shot, a
 * revenant missile, isn't on it, so it may trigger whatever a monster may
 * (a monster-usable lift or door line, a teleport).
 */
const NEVER_TRIGGERS = new Set(['MT_ROCKET', 'MT_PLASMA', 'MT_BFG', 'MT_TROOPSHOT', 'MT_HEADSHOT', 'MT_BRUISERSHOT']);

/**
 * The walk-over specials a monster may trigger: raise door (W1 4), the lifts
 * (W1 10, WR 88), and the teleports (W1 39, WR 97 and the monster-only 125,
 * 126), which aren't built yet. That's how a monster chasing you follows
 * you through a door or onto a lift.
 */
const MONSTER_CROSSABLE = new Set([39, 97, 125, 126, 4, 10, 88]);

/**
 * `thing`'s move took its centre across `line` (which has a special), from
 * `side` (0 front, 1 back): does what the special says. Our
 * `P_CrossSpecialLine` (p_spec.c).
 *
 * Built so far, the door and lift specials:
 *
 * | special | kind | does |
 * |---|---|---|
 * | 2, 3, 4 | once (W1) | tagged doors: open, close, open-wait-close |
 * | 108, 109, 110 | once (W1) | blazing open-wait-close, open, close |
 * | 10, 121 | once (W1) | tagged lifts: down, wait, up (`evDoPlat`), and blazing |
 * | 86, 75, 90 | repeatable (WR) | doors: open, close, open-wait-close |
 * | 105, 106, 107 | repeatable (WR) | blazing open-wait-close, open, close |
 * | 88, 120 | repeatable (WR) | lifts, and blazing |
 *
 * A W1 line's special is cleared after it fires, whatever it did: unlike a
 * switch, it doesn't check whether a sector started. Either side works;
 * only the teleports (not built yet) read `side`: they work from the front only.
 *
 * Not built yet: the floor, ceiling, crusher, light, stairs and exit lines
 * (Lessons 38b, 39 and 48), the door that closes for 30 seconds (16, 76:
 * Lesson 39), and teleports.
 */
export function crossSpecialLine(world: DoorWorld, line: Line, side: LineSide, thing: Mobj): void {
  // Triggers that other things can activate.
  if (!thing.player) {
    // Things that should NOT trigger specials...
    if (NEVER_TRIGGERS.has(thing.info.name)) return;
    if (!MONSTER_CROSSABLE.has(line.special)) return;
  }

  switch (line.special) {
    // TRIGGERS (W1): all from here to RETRIGGERS.
    case 2:
      evDoDoor(world, line, 'open');
      line.special = 0;
      break;
    case 3:
      evDoDoor(world, line, 'close');
      line.special = 0;
      break;
    case 4:
      evDoDoor(world, line, 'normal');
      line.special = 0;
      break;
    case 10:
      evDoPlat(world, line, 'downWaitUpStay');
      line.special = 0;
      break;
    case 108:
      evDoDoor(world, line, 'blazeRaise');
      line.special = 0;
      break;
    case 109:
      evDoDoor(world, line, 'blazeOpen');
      line.special = 0;
      break;
    case 110:
      evDoDoor(world, line, 'blazeClose');
      line.special = 0;
      break;
    case 121:
      evDoPlat(world, line, 'blazeDWUS');
      line.special = 0;
      break;

    // RETRIGGERS (WR): all from here till end.
    case 75:
      evDoDoor(world, line, 'close');
      break;
    case 86:
      evDoDoor(world, line, 'open');
      break;
    case 88:
      evDoPlat(world, line, 'downWaitUpStay');
      break;
    case 90:
      evDoDoor(world, line, 'normal');
      break;
    case 105:
      evDoDoor(world, line, 'blazeRaise');
      break;
    case 106:
      evDoDoor(world, line, 'blazeOpen');
      break;
    case 107:
      evDoDoor(world, line, 'blazeClose');
      break;
    case 120:
      evDoPlat(world, line, 'blazeDWUS');
      break;
  }
}
