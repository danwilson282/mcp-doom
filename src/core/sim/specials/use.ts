// Pressing use: reaching out to the line in front of you and doing what its
// special says. Our P_UseLines and PTR_UseTraverse (p_map.c) and
// P_UseSpecialLine (p_switch.c), the door, locked door, lift, floor,
// stairs, ceiling, donut, light and exit specials.
import { startSound } from '../../audio/sounds';
import type { Line } from '../../map/types';
import { ML_SECRET } from '../../map/types';
import { toFineIndex } from '../../math/angle';
import { FRACUNIT } from '../../math/fixed';
import { finecosine, finesine } from '../../math/tables';
import { lineOpening, pointOnLineSide, type LineSide } from '../map';
import type { Mobj } from '../Mobj';
import { pathTraverse, PT_ADDLINES } from '../pathTraverse';
import type { Player } from '../player';
import type { World } from '../spawn';
import { evDoCeiling } from './ceilings';
import type { SpecialWorld } from './crossing';
import { evDoDoor, evDoLockedDoor, evVerticalDoor } from './doors';
import { evBuildStairs, evDoDonut, evDoFloor } from './floors';
import { evLightTurnOn } from './lights';
import { evDoPlat } from './plats';
import { changeSwitchTexture } from './switches';

/** What using a line needs from the world: what the movers need, and the button list. */
export type UseWorld = SpecialWorld & Pick<World, 'buttonlist'>;

/** How far a player can reach to use a line (p_local.h): 64 map units. */
export const USERANGE = 64 * FRACUNIT;

/**
 * `player` pressed use: traces USERANGE straight ahead and uses the first
 * line with a special it reaches. Our `P_UseLines` with `PTR_UseTraverse`
 * (p_map.c).
 *
 * The lines crossed are looked at nearest first:
 * - no special, and no gap to see through (a wall, a shut door): the reach
 *   stops there ("can't use through a wall"), with a grunt (`noway`);
 * - no special, but a gap: keep going;
 * - a special: use it (only from its front: see `useSpecialLine`) and stop.
 *   Only one special line is ever used per press.
 *
 * Things don't get in the way: the trace collects lines only (`PT_ADDLINES`).
 */
export function useLines(world: UseWorld, player: Player): void {
  const usething = player.mo;
  const fine = toFineIndex(usething.angle);
  const { x: x1, y: y1 } = usething;
  // `(USERANGE >> FRACBITS) * finecosine[angle]`: 64 times a fixed number
  // of at most 1.0, so it fits in an int.
  const x2 = (x1 + (USERANGE / FRACUNIT) * finecosine[fine]!) | 0;
  const y2 = (y1 + (USERANGE / FRACUNIT) * finesine[fine]!) | 0;

  pathTraverse(world.level, x1, y1, x2, y2, PT_ADDLINES, (ic) => {
    if (!('line' in ic)) return true; // lines only were asked for
    const { line } = ic;
    if (!line.special) {
      const opening = lineOpening(line);
      // Can't use through a wall: a one-sided line has no opening at all.
      if (!opening || opening.openrange <= 0) {
        startSound(world, usething, 'noway');
        return false;
      }
      return true; // not a special line, but keep checking
    }
    useSpecialLine(world, usething, line, pointOnLineSide(usething.x, usething.y, line));
    return false; // can't use more than one special line in a row
  });
}

/**
 * The door specials a monster may use (opening doors it walks into as it
 * chases you: `move`): the plain door, and the stay-open locked doors, which then
 * turn it away for having no key (`evVerticalDoor`).
 */
const MONSTER_USABLE = new Set([1, 32, 33, 34]);

/**
 * `thing` used `line` from `side` (0 front, 1 back): does what its special
 * says. Returns false if it couldn't be used at all (from the back, or by a
 * monster), true otherwise, even if the special did nothing. Our
 * `P_UseSpecialLine` (p_switch.c).
 *
 * Built so far, the door, locked door, lift, floor, stairs, ceiling, light and exit specials:
 *
 * | special | kind | does |
 * |---|---|---|
 * | 1, 26–28 | manual | open, wait, close (`evVerticalDoor`); 26–28 need the blue, yellow, red key |
 * | 31–34 | manual | open, stay open; 32–34 need the blue, red, yellow key |
 * | 133, 135, 137 | switch, once (S1) | with the blue, red, yellow key: tagged doors blaze open (`evDoLockedDoor`) |
 * | 99, 134, 136 | switch, repeatable (SR) | the same, blue, red, yellow |
 * | 117, 118 | manual | the blazing (4× speed) 1 and 31 |
 * | 29, 50, 103, 111–113 | switch, once (S1) | tagged doors: open-wait-close, close, open, and blazing raise, open, close |
 * | 63, 42, 61, 114–116 | switch, repeatable (SR) | the same |
 * | 21, 122 | switch, once (S1) | tagged lifts: down, wait, up (`evDoPlat`), and blazing |
 * | 62, 123 | switch, repeatable (SR) | the same |
 * | 102, 23, 71 | switch, once (S1) | tagged floors (`evDoFloor`): lower to the highest floor around, to the lowest, turbo to 8 above the highest |
 * | 101, 18, 131, 140 | switch, once (S1) | raise to the lowest ceiling around, to the next floor up, turbo to the next floor, 512 up |
 * | 45, 60, 70 | switch, repeatable (SR) | the lowering floors |
 * | 64, 69, 132 | switch, repeatable (SR) | the raising floors (no 512) |
 * | 7, 127 | switch, once (S1) | stairs (`evBuildStairs`): 8 high, slow; 16 high, fast |
 * | 41, 49 | switch, once (S1) | tagged ceilings (`evDoCeiling`): lower to the floor; crush and raise |
 * | 43 | switch, repeatable (SR) | lower the ceiling to the floor |
 * | 55, 65 | S1, SR | the crushing floor (`raiseFloorCrush`) |
 * | 15, 14 | switch, once (S1) | raise 24 or 32, taking the switch room's flat (`raiseAndChange`) |
 * | 20 | switch, once (S1) | raise to the next floor up, taking the flat, clearing the special (`raiseToNearestAndChange`) |
 * | 66, 67, 68 | switch, repeatable (SR) | the same three |
 * | 9 | switch, once (S1) | donut (`evDoDonut`) |
 * | 138, 139 | switch, repeatable (SR) | tagged lights on (255) or very dark (35) (`evLightTurnOn`); always flips |
 * | 11, 51 | switch, once (S1) | the exit, the secret exit (`G_ExitLevel`, `G_SecretExitLevel`) |
 *
 * A switch that worked flips its texture (`changeSwitchTexture`); one that
 * started nothing (its sectors were all busy) stays as it is, special and all.
 * The light switches can't fail, so they always flip.
 *
 * The exits only leave a note, `world.exit`: the game ends the level at the
 * start of the next tic.
 */
export function useSpecialLine(world: UseWorld, thing: Mobj, line: Line, side: LineSide): boolean {
  // Use the back sides of VERY SPECIAL lines... (vanilla's comment; only an
  // unused sliding door, 124, would have been one).
  if (side) return false;

  // Monsters can only open doors, and never secret ones.
  if (!thing.player) {
    if (line.flags & ML_SECRET) return false;
    if (!MONSTER_USABLE.has(line.special)) return false;
  }

  switch (line.special) {
    // Manual doors: the door is the sector behind the line.
    case 1:
    case 26:
    case 27:
    case 28:
    case 31:
    case 32:
    case 33:
    case 34:
    case 117:
    case 118:
      evVerticalDoor(world, line, thing);
      break;

    // Switches, once (S1).
    case 11: // Exit level
      changeSwitchTexture(world, line, false);
      world.exit = 'normal';
      break;
    case 51: // Secret EXIT
      changeSwitchTexture(world, line, false);
      world.exit = 'secret';
      break;
    case 29:
      if (evDoDoor(world, line, 'normal')) changeSwitchTexture(world, line, false);
      break;
    case 50:
      if (evDoDoor(world, line, 'close')) changeSwitchTexture(world, line, false);
      break;
    case 103:
      if (evDoDoor(world, line, 'open')) changeSwitchTexture(world, line, false);
      break;
    case 111:
      if (evDoDoor(world, line, 'blazeRaise')) changeSwitchTexture(world, line, false);
      break;
    case 112:
      if (evDoDoor(world, line, 'blazeOpen')) changeSwitchTexture(world, line, false);
      break;
    case 113:
      if (evDoDoor(world, line, 'blazeClose')) changeSwitchTexture(world, line, false);
      break;
    case 133: // blue
    case 135: // red
    case 137: // yellow
      if (evDoLockedDoor(world, line, 'blazeOpen', thing)) changeSwitchTexture(world, line, false);
      break;
    case 21:
      if (evDoPlat(world, line, 'downWaitUpStay')) changeSwitchTexture(world, line, false);
      break;
    case 122:
      if (evDoPlat(world, line, 'blazeDWUS')) changeSwitchTexture(world, line, false);
      break;
    case 7:
      if (evBuildStairs(world, line, 'build8')) changeSwitchTexture(world, line, false);
      break;
    case 18:
      if (evDoFloor(world, line, 'raiseFloorToNearest')) changeSwitchTexture(world, line, false);
      break;
    case 23:
      if (evDoFloor(world, line, 'lowerFloorToLowest')) changeSwitchTexture(world, line, false);
      break;
    case 71:
      if (evDoFloor(world, line, 'turboLower')) changeSwitchTexture(world, line, false);
      break;
    case 101:
      if (evDoFloor(world, line, 'raiseFloor')) changeSwitchTexture(world, line, false);
      break;
    case 102:
      if (evDoFloor(world, line, 'lowerFloor')) changeSwitchTexture(world, line, false);
      break;
    case 127:
      if (evBuildStairs(world, line, 'turbo16')) changeSwitchTexture(world, line, false);
      break;
    case 131:
      if (evDoFloor(world, line, 'raiseFloorTurbo')) changeSwitchTexture(world, line, false);
      break;
    case 140:
      if (evDoFloor(world, line, 'raiseFloor512')) changeSwitchTexture(world, line, false);
      break;
    case 41:
      if (evDoCeiling(world, line, 'lowerToFloor')) changeSwitchTexture(world, line, false);
      break;
    case 49:
      if (evDoCeiling(world, line, 'crushAndRaise')) changeSwitchTexture(world, line, false);
      break;
    case 55:
      if (evDoFloor(world, line, 'raiseFloorCrush')) changeSwitchTexture(world, line, false);
      break;
    case 9:
      if (evDoDonut(world, line)) changeSwitchTexture(world, line, false);
      break;
    case 14:
      if (evDoPlat(world, line, 'raiseAndChange', 32)) changeSwitchTexture(world, line, false);
      break;
    case 15:
      if (evDoPlat(world, line, 'raiseAndChange', 24)) changeSwitchTexture(world, line, false);
      break;
    case 20:
      if (evDoPlat(world, line, 'raiseToNearestAndChange')) changeSwitchTexture(world, line, false);
      break;

    // Buttons: switches that can be used again (SR).
    case 42:
      if (evDoDoor(world, line, 'close')) changeSwitchTexture(world, line, true);
      break;
    case 61:
      if (evDoDoor(world, line, 'open')) changeSwitchTexture(world, line, true);
      break;
    case 63:
      if (evDoDoor(world, line, 'normal')) changeSwitchTexture(world, line, true);
      break;
    case 114:
      if (evDoDoor(world, line, 'blazeRaise')) changeSwitchTexture(world, line, true);
      break;
    case 115:
      if (evDoDoor(world, line, 'blazeOpen')) changeSwitchTexture(world, line, true);
      break;
    case 116:
      if (evDoDoor(world, line, 'blazeClose')) changeSwitchTexture(world, line, true);
      break;
    case 99: // blue
    case 134: // red
    case 136: // yellow
      if (evDoLockedDoor(world, line, 'blazeOpen', thing)) changeSwitchTexture(world, line, true);
      break;
    case 62:
      if (evDoPlat(world, line, 'downWaitUpStay')) changeSwitchTexture(world, line, true);
      break;
    case 123:
      if (evDoPlat(world, line, 'blazeDWUS')) changeSwitchTexture(world, line, true);
      break;
    case 45:
      if (evDoFloor(world, line, 'lowerFloor')) changeSwitchTexture(world, line, true);
      break;
    case 60:
      if (evDoFloor(world, line, 'lowerFloorToLowest')) changeSwitchTexture(world, line, true);
      break;
    case 64:
      if (evDoFloor(world, line, 'raiseFloor')) changeSwitchTexture(world, line, true);
      break;
    case 69:
      if (evDoFloor(world, line, 'raiseFloorToNearest')) changeSwitchTexture(world, line, true);
      break;
    case 70:
      if (evDoFloor(world, line, 'turboLower')) changeSwitchTexture(world, line, true);
      break;
    case 132:
      if (evDoFloor(world, line, 'raiseFloorTurbo')) changeSwitchTexture(world, line, true);
      break;
    case 43:
      if (evDoCeiling(world, line, 'lowerToFloor')) changeSwitchTexture(world, line, true);
      break;
    case 65:
      if (evDoFloor(world, line, 'raiseFloorCrush')) changeSwitchTexture(world, line, true);
      break;
    case 66:
      if (evDoPlat(world, line, 'raiseAndChange', 24)) changeSwitchTexture(world, line, true);
      break;
    case 67:
      if (evDoPlat(world, line, 'raiseAndChange', 32)) changeSwitchTexture(world, line, true);
      break;
    case 68:
      if (evDoPlat(world, line, 'raiseToNearestAndChange')) changeSwitchTexture(world, line, true);
      break;
    case 138: // Light Turn On
      evLightTurnOn(world, line, 255);
      changeSwitchTexture(world, line, true);
      break;
    case 139: // Light Turn Off
      evLightTurnOn(world, line, 35);
      changeSwitchTexture(world, line, true);
      break;
  }
  return true;
}
