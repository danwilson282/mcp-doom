// The level-wide specials: what starts when a level loads, and what runs
// once per tic after the thinkers. Our P_SpawnSpecials and P_UpdateSpecials
// (p_spec.c).
//
// So far: the sector lights, animated pictures, scrolling walls and
// buttons. Not built yet: the other sector specials (damage, secrets and
// timed doors: Lesson 39c) and the level timer (`-timer`, Lesson 48).
import { FRACUNIT } from '../../math/fixed';
import type { World } from '../spawn';
import { animatePics, type PicAnimation } from './animations';
import { FASTDARK, SLOWDARK, spawnFireFlicker, spawnGlowingLight, spawnLightFlash, spawnStrobeFlash } from './lights';
import { updateButtons } from './switches';

/** The scrolling wall line special: its front side's texture slides left, one unit a tic. */
export const SCROLL_LEFT = 48;

/**
 * Starts the level's specials, once, after its things have spawned. Our
 * `P_SpawnSpecials` (p_spec.c): first each sector's light, then the list
 * of scrolling lines.
 *
 * | sector special | light |
 * |---|---|
 * | 1 | blinks at random (`spawnLightFlash`) |
 * | 2, 3 | strobes, fast or slow, each starting after a random 1–8 tics |
 * | 4 | strobes fast, like 2; its special stays (it hurts too, Lesson 39c) |
 * | 8 | glows (`spawnGlowingLight`) |
 * | 12, 13 | strobes, slow or fast, all in step |
 * | 17 | flickers like a fire (`spawnFireFlicker`) |
 *
 * Each spawner clears the sector's special. The sectors go in number order,
 * and the blinks and the out-of-step strobes roll P_Random as they start,
 * so the order is part of what keeps a demo in sync.
 *
 * VANILLA QUIRK: `linespeciallist` has room for MAXLINEANIMS (64) lines
 * and vanilla doesn't check, so a 65th scrolling line writes past its end.
 * Ours has no end.
 */
export function spawnSpecials(world: World): void {
  for (const sector of world.level.sectors) {
    switch (sector.special) {
      case 1: // FLICKERING LIGHTS
        spawnLightFlash(world, sector);
        break;
      case 2: // STROBE FAST
        spawnStrobeFlash(world, sector, FASTDARK, false);
        break;
      case 3: // STROBE SLOW
        spawnStrobeFlash(world, sector, SLOWDARK, false);
        break;
      case 4: // STROBE FAST/DEATH SLIME
        spawnStrobeFlash(world, sector, FASTDARK, false);
        sector.special = 4;
        break;
      case 8: // GLOWING LIGHT
        spawnGlowingLight(world, sector);
        break;
      case 12: // SYNC STROBE SLOW
        spawnStrobeFlash(world, sector, SLOWDARK, true);
        break;
      case 13: // SYNC STROBE FAST
        spawnStrobeFlash(world, sector, FASTDARK, true);
        break;
      case 17:
        spawnFireFlicker(world, sector);
        break;
    }
  }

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
