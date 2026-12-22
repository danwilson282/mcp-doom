// What a sector does to a player standing in it: the damaging floors and
// the secrets. Our P_PlayerInSpecialSector (p_spec.c).
//
// Not built yet: the radiation suit (`pw_ironfeet`, Lesson 40b) that keeps
// the slime off, god mode (Lesson 47), and special 11's exit (Lesson 48).
import { damageMobj, type DamageWorld } from '../interaction';
import type { Player } from '../player';
import type { World } from '../spawn';

/** What standing in a special sector needs: something to hurt with, and the clock it bites on. */
export type SectorSpecialWorld = DamageWorld & Pick<World, 'leveltime'>;

/**
 * `player` is in a sector with a special: does what it says, if their feet
 * are on its floor. Called from `playerThink` every tic the sector under
 * the player's centre has a special. Our `P_PlayerInSpecialSector` (p_spec.c).
 *
 * | special | does |
 * |---|---|
 * | 7 | nukage: 5 damage |
 * | 5 | hellslime: 10 damage |
 * | 16, 4 | super hellslime, and the strobing slime: 20 damage |
 * | 11 | the episode finale's floor: 20 damage (and, later, the exit) |
 * | 9 | a secret: one more in `secretcount`, and the special is cleared |
 *
 * The damage lands only on the tics when `leveltime & 0x1f` is 0, one in
 * 32: 5 to 20 health a little under once a second. The lights (1, 2, 3, 8,
 * 12, 13, 17) and timed doors (10, 14) cleared their specials at level
 * start, so they never get here.
 *
 * VANILLA QUIRK: "on the floor" is the player's z equal to the floor height
 * of the sector under their centre, not to their `floorz`. Standing with
 * your centre over slime but your feet held up by a ledge (or a thing)
 * beside it is safe; so is the first tic of a fall onto it.
 */
export function playerInSpecialSector(world: SectorSpecialWorld, player: Player): void {
  const sector = player.mo.subsector.sector;

  // Falling, not all the way down yet?
  if (player.mo.z !== sector.floorheight) return;

  // Has hit ground.
  const bite = !(world.leveltime & 0x1f);
  switch (sector.special) {
    case 5: // HELLSLIME DAMAGE
      if (bite) damageMobj(world, player.mo, 10);
      break;
    case 7: // NUKAGE DAMAGE
      if (bite) damageMobj(world, player.mo, 5);
      break;
    case 16: // SUPER HELLSLIME DAMAGE
    case 4: // STROBE HURT
      // VANILLA QUIRK: here even the suit leaks: vanilla rolls `P_Random() < 5`
      // (2%) to hurt a player wearing one, every tic, so with the suit (Lesson
      // 40b) this floor rolls the dice on every tic you stand on it.
      if (bite) damageMobj(world, player.mo, 20);
      break;
    case 9: // SECRET SECTOR
      player.secretcount++;
      sector.special = 0;
      break;
    case 11: // EXIT SUPER DAMAGE! (for E1M8 finale)
      // Vanilla also turns god mode off here, and exits the level once the
      // player's health is 10 or less (Lesson 48).
      if (bite) damageMobj(world, player.mo, 20);
      break;
    default:
      throw new Error(`P_PlayerInSpecialSector: unknown special ${sector.special}`);
  }
}
