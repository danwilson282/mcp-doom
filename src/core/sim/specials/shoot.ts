// Shooting a line: what a gun-activated ("G") special does when a shot
// crosses it. Our P_ShootSpecialLine (p_spec.c). `lineAttack` (attack.ts)
// calls it for every special line its trace crosses.
import type { Line } from '../../map/types';
import type { Mobj } from '../Mobj';
import { evDoDoor } from './doors';
import { evDoFloor } from './floors';
import { evDoPlat } from './plats';
import { changeSwitchTexture } from './switches';
import type { UseWorld } from './use';

/** What shooting a line needs from the world: the same as using one (the movers, and the button list). */
export type ShootWorld = UseWorld;

/**
 * A shot from `thing` crossed `line` (which has a special): does what a
 * gun special says. Our `P_ShootSpecialLine` (p_spec.c).
 *
 * | special | kind | does |
 * |---|---|---|
 * | 24 | once (G1) | tagged floors up to the lowest ceiling around (`raiseFloor`) |
 * | 46 | repeatable (GR) | tagged doors open and stay open |
 * | 47 | once (G1) | tagged floors up to the next floor, taking the line's front flat (`raiseToNearestAndChange`) |
 *
 * A monster's shot works 46 only. Every other special ignores a shot.
 *
 * VANILLA QUIRK: the switch flips whatever the mover did: a G1 line whose
 * sectors are all busy (or that has none) is spent anyway. Either side of
 * the line works, too: there's no side check at all.
 */
export function shootSpecialLine(world: ShootWorld, thing: Mobj, line: Line): void {
  // Impacts that other things can activate.
  if (!thing.player && line.special !== 46) return;

  switch (line.special) {
    case 24: // RAISE FLOOR
      evDoFloor(world, line, 'raiseFloor');
      changeSwitchTexture(world, line, false);
      break;
    case 46: // OPEN DOOR
      evDoDoor(world, line, 'open');
      changeSwitchTexture(world, line, true);
      break;
    case 47: // RAISE FLOOR NEAR AND CHANGE
      evDoPlat(world, line, 'raiseToNearestAndChange', 0);
      changeSwitchTexture(world, line, false);
      break;
  }
}
