// Walking over a line: what a walk-over ("W") special does when something
// crosses it. Our P_CrossSpecialLine (p_spec.c), the door, lift, floor,
// stairs, ceiling, crusher, teleport and light rows so far. `tryMove` finds the crossings; `newWorld` points the level's
// `crossSpecialLine` hook here.
import type { Line } from '../../map/types';
import type { LineSide, TeleportWorld } from '../map';
import type { Mobj } from '../Mobj';
import { type CeilingWorld, evCeilingCrushStop, evDoCeiling } from './ceilings';
import { evDoDoor } from './doors';
import { evBuildStairs, evDoFloor, type FloorWorld } from './floors';
import { evLightTurnOn, evStartLightStrobing, evTurnTagLightsOff } from './lights';
import { evDoPlat, evStopPlat, type PlatWorld } from './plats';
import type { World } from '../spawn';
import { evTeleport } from './teleport';

/** What a line special needs from the world: what every mover needs, the active ceilings and lifts, what a teleport stomps with, and the exit note. */
export type SpecialWorld = CeilingWorld & PlatWorld & FloorWorld & TeleportWorld & Pick<World, 'exit'>;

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
 * 126). That's how a monster chasing you follows you through a door, onto
 * a lift or through a teleporter.
 */
const MONSTER_CROSSABLE = new Set([39, 97, 125, 126, 4, 10, 88]);

/**
 * `thing`'s move took its centre across `line` (which has a special), from
 * `side` (0 front, 1 back): does what the special says. Our
 * `P_CrossSpecialLine` (p_spec.c).
 *
 * Built so far, the door, lift, floor, stairs, ceiling, crusher, teleport and light specials:
 *
 * | special | kind | does |
 * |---|---|---|
 * | 2, 3, 4 | once (W1) | tagged doors: open, close, open-wait-close |
 * | 16 | once (W1) | tagged doors: close, wait 30 seconds, open (`close30ThenOpen`) |
 * | 108, 109, 110 | once (W1) | blazing open-wait-close, open, close |
 * | 10, 121 | once (W1) | tagged lifts: down, wait, up (`evDoPlat`), and blazing |
 * | 86, 75, 90 | repeatable (WR) | doors: open, close, open-wait-close |
 * | 76 | repeatable (WR) | close, wait 30 seconds, open |
 * | 105, 106, 107 | repeatable (WR) | blazing open-wait-close, open, close |
 * | 88, 120 | repeatable (WR) | lifts, and blazing |
 * | 19, 38, 36, 37 | once (W1) | tagged floors (`evDoFloor`): lower to the highest floor around, to the lowest, turbo, lower and change |
 * | 5, 119, 130, 58, 59 | once (W1) | raise to the lowest ceiling around, to the next floor up, turbo, 24 up, 24 up and change |
 * | 83, 82, 98, 84 | repeatable (WR) | the lowering floors |
 * | 91, 128, 129, 92, 93 | repeatable (WR) | the raising floors |
 * | 8, 100 | once (W1) | stairs (`evBuildStairs`): 8 high, slow; 16 high, fast |
 * | 44, 25, 6, 141 | once (W1) | tagged ceilings (`evDoCeiling`): lower to 8 above the floor, crush and raise, fast, silent |
 * | 72, 73, 77 | repeatable (WR) | lower to 8 above the floor, crush and raise, fast |
 * | 57, 74 | W1, WR | stop the tagged crushers (`evCeilingCrushStop`) |
 * | 40 | once (W1) | raise the ceiling to the highest around, and lower the floor (see the quirk) |
 * | 56, 94 | W1, WR | the crushing floor (`raiseFloorCrush`) |
 * | 53, 87 | W1, WR | perpetual lifts (`perpetualRaise`), restarting stopped ones |
 * | 54, 89 | W1, WR | stop the tagged lifts (`evStopPlat`) |
 * | 22, 95 | W1, WR | raise to the next floor up, taking the line's front flat (`raiseToNearestAndChange`) |
 * | 30, 96 | W1, WR | raise by the shortest lower texture (`raiseToTexture`) |
 * | 39, 97 | W1, WR | teleport to the tagged sector's destination (`evTeleport`) |
 * | 125, 126 | W1, WR | the same, for monsters only |
 * | 13, 35, 12 | once (W1) | tagged lights (`evLightTurnOn`): 255, 35 (very dark), the brightest neighbour's |
 * | 81, 79, 80 | repeatable (WR) | the same |
 * | 104 | once (W1) | tagged lights off: down to the darkest neighbour's (`evTurnTagLightsOff`) |
 * | 17 | once (W1) | tagged lights strobe, slow and out of step (`evStartLightStrobing`) |
 * | 52, 124 | W1 | the exit, the secret exit (`G_ExitLevel`, `G_SecretExitLevel`) |
 *
 * A W1 line's special is cleared after it fires, whatever it did: unlike a
 * switch, it doesn't check whether a sector started. Either side works;
 * only the teleports read `side`: they work from the front only.
 *
 * VANILLA QUIRK: so a W1 teleport (39) crossed from the back is spent
 * without teleporting anyone. The monster-only 125 isn't: it checks for a
 * monster before it does anything, so a player crossing it leaves it live.
 *
 * VANILLA QUIRK: line 40 starts the ceiling first, which claims the sector
 * (`specialdata`), so the floor finds it busy and never moves.
 *
 * The exits only leave a note, `world.exit`: the game ends the level at the
 * start of the next tic. Their specials aren't cleared.
 */
export function crossSpecialLine(world: SpecialWorld, line: Line, side: LineSide, thing: Mobj): void {
  // Triggers that other things can activate.
  if (!thing.player) {
    // Things that should NOT trigger specials...
    if (NEVER_TRIGGERS.has(thing.info.name)) return;
    if (!MONSTER_CROSSABLE.has(line.special)) return;
  }

  switch (line.special) {
    // TRIGGERS (W1): all from here to RETRIGGERS.
    case 52: // EXIT!
      world.exit = 'normal';
      break;
    case 124: // Secret EXIT
      world.exit = 'secret';
      break;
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
    case 16:
      evDoDoor(world, line, 'close30ThenOpen');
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
    case 5:
      evDoFloor(world, line, 'raiseFloor');
      line.special = 0;
      break;
    case 8:
      evBuildStairs(world, line, 'build8');
      line.special = 0;
      break;
    case 19:
      evDoFloor(world, line, 'lowerFloor');
      line.special = 0;
      break;
    case 36:
      evDoFloor(world, line, 'turboLower');
      line.special = 0;
      break;
    case 37:
      evDoFloor(world, line, 'lowerAndChange');
      line.special = 0;
      break;
    case 38:
      evDoFloor(world, line, 'lowerFloorToLowest');
      line.special = 0;
      break;
    case 58:
      evDoFloor(world, line, 'raiseFloor24');
      line.special = 0;
      break;
    case 59:
      evDoFloor(world, line, 'raiseFloor24AndChange');
      line.special = 0;
      break;
    case 100:
      evBuildStairs(world, line, 'turbo16');
      line.special = 0;
      break;
    case 119:
      evDoFloor(world, line, 'raiseFloorToNearest');
      line.special = 0;
      break;
    case 130:
      evDoFloor(world, line, 'raiseFloorTurbo');
      line.special = 0;
      break;
    case 6:
      evDoCeiling(world, line, 'fastCrushAndRaise');
      line.special = 0;
      break;
    case 25:
      evDoCeiling(world, line, 'crushAndRaise');
      line.special = 0;
      break;
    case 40:
      evDoCeiling(world, line, 'raiseToHighest');
      evDoFloor(world, line, 'lowerFloorToLowest');
      line.special = 0;
      break;
    case 44:
      evDoCeiling(world, line, 'lowerAndCrush');
      line.special = 0;
      break;
    case 56:
      evDoFloor(world, line, 'raiseFloorCrush');
      line.special = 0;
      break;
    case 57:
      evCeilingCrushStop(world, line);
      line.special = 0;
      break;
    case 141:
      evDoCeiling(world, line, 'silentCrushAndRaise');
      line.special = 0;
      break;
    case 22:
      evDoPlat(world, line, 'raiseToNearestAndChange');
      line.special = 0;
      break;
    case 30:
      evDoFloor(world, line, 'raiseToTexture');
      line.special = 0;
      break;
    case 53:
      evDoPlat(world, line, 'perpetualRaise');
      line.special = 0;
      break;
    case 54:
      evStopPlat(world, line);
      line.special = 0;
      break;
    case 39: // TELEPORT!
      evTeleport(world, line, side, thing);
      line.special = 0;
      break;
    case 125: // TELEPORT MonsterONLY
      if (!thing.player) {
        evTeleport(world, line, side, thing);
        line.special = 0;
      }
      break;

    case 12: // Light Turn On - brightest near
      evLightTurnOn(world, line, 0);
      line.special = 0;
      break;
    case 13: // Light Turn On 255
      evLightTurnOn(world, line, 255);
      line.special = 0;
      break;
    case 17: // Start Light Strobing
      evStartLightStrobing(world, line);
      line.special = 0;
      break;
    case 35: // Lights Very Dark
      evLightTurnOn(world, line, 35);
      line.special = 0;
      break;
    case 104: // Turn lights off in sector(tag)
      evTurnTagLightsOff(world, line);
      line.special = 0;
      break;

    // RETRIGGERS (WR): all from here till end.
    case 79: // Lights Very Dark
      evLightTurnOn(world, line, 35);
      break;
    case 80: // Light Turn On - brightest near
      evLightTurnOn(world, line, 0);
      break;
    case 81: // Light Turn On 255
      evLightTurnOn(world, line, 255);
      break;
    case 75:
      evDoDoor(world, line, 'close');
      break;
    case 76:
      evDoDoor(world, line, 'close30ThenOpen');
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
    case 82:
      evDoFloor(world, line, 'lowerFloorToLowest');
      break;
    case 83:
      evDoFloor(world, line, 'lowerFloor');
      break;
    case 84:
      evDoFloor(world, line, 'lowerAndChange');
      break;
    case 91:
      evDoFloor(world, line, 'raiseFloor');
      break;
    case 92:
      evDoFloor(world, line, 'raiseFloor24');
      break;
    case 93:
      evDoFloor(world, line, 'raiseFloor24AndChange');
      break;
    case 98:
      evDoFloor(world, line, 'turboLower');
      break;
    case 128:
      evDoFloor(world, line, 'raiseFloorToNearest');
      break;
    case 129:
      evDoFloor(world, line, 'raiseFloorTurbo');
      break;
    case 72:
      evDoCeiling(world, line, 'lowerAndCrush');
      break;
    case 73:
      evDoCeiling(world, line, 'crushAndRaise');
      break;
    case 74:
      evCeilingCrushStop(world, line);
      break;
    case 77:
      evDoCeiling(world, line, 'fastCrushAndRaise');
      break;
    case 94:
      evDoFloor(world, line, 'raiseFloorCrush');
      break;
    case 87:
      evDoPlat(world, line, 'perpetualRaise');
      break;
    case 89:
      evStopPlat(world, line);
      break;
    case 95:
      evDoPlat(world, line, 'raiseToNearestAndChange');
      break;
    case 96:
      evDoFloor(world, line, 'raiseToTexture');
      break;
    case 97: // TELEPORT!
      evTeleport(world, line, side, thing);
      break;
    case 126: // TELEPORT MonsterONLY
      if (!thing.player) evTeleport(world, line, side, thing);
      break;
  }
}
