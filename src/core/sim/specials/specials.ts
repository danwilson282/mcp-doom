// The level-wide specials: what starts when a level loads, and what runs
// once per tic after the thinkers. Our P_SpawnSpecials and P_UpdateSpecials
// (p_spec.c).
//
// So far: animated pictures, scrolling walls and buttons. Not built yet:
// the sector specials (lights: Lesson 39b; damage, secrets and timed doors:
// Lesson 39c) and the level timer (`-timer`, Lesson 48).
import { FRACUNIT } from '../../math/fixed';
import type { World } from '../spawn';
import { animatePics, type PicAnimation } from './animations';
import { updateButtons } from './switches';

/** The scrolling wall line special: its front side's texture slides left, one unit a tic. */
export const SCROLL_LEFT = 48;

/**
 * Starts the level's specials, once, after its things have spawned. Our
 * `P_SpawnSpecials` (p_spec.c), the line part: list the scrolling lines.
 *
 * VANILLA QUIRK: `linespeciallist` has room for MAXLINEANIMS (64) lines
 * and vanilla doesn't check, so a 65th scrolling line writes past its end.
 * Ours has no end.
 */
export function spawnSpecials(world: World): void {
  world.linespeciallist = world.level.lines.filter((line) => line.special === SCROLL_LEFT);
}

/**
 * One tic of the level-wide specials, after the thinkers and before
 * `leveltime` counts the tic. Our `P_UpdateSpecials` (p_spec.c): animate
 * the pictures (when the platform has handed in a WAD's), slide the
 * scrolling walls, then count the lit buttons down.
 */
export function updateSpecials(world: World, pics?: PicAnimation | null): void {
  if (pics) animatePics(pics.anims, pics.translation, world.leveltime);
  for (const line of world.linespeciallist) {
    // The only line effect there is: special 48.
    const front = world.level.sides[line.sidenum[0]]!;
    front.textureoffset = (front.textureoffset + FRACUNIT) | 0;
  }
  updateButtons(world);
}
