// Which palette the screen is shown through: the status bar's screen
// flashes. Our slice of ST_doPaletteStuff (st_stuff.c): the gold pickup
// flash. The core only picks a palette number; the platform swaps the
// colours (vanilla's I_SetPalette), so the framebuffer itself never changes.
//
// Not built yet: the red flash when hurt and the berserk tint (`damagecount`,
// Lesson 47; berserk, Lesson 40b) and the radiation suit's green (Lesson 40b).
import { NUMBONUSPALS, STARTBONUSPALS } from '../render/palette';
import type { Player } from '../sim/player';

/**
 * The PLAYPAL palette (0–13) to show `player`'s view through. While the
 * pickup flash lasts (`bonuscount` above 0), one of the gold palettes, the
 * brighter the more tics are left: every 8 tics of flash is one step up,
 * rounding up, as far as the last one. Otherwise palette 0.
 *
 * VANILLA QUIRK: rounding up means any flash is at least one step in, so the
 * faintest gold palette (9) is never shown: one pickup (6 tics) shows 10.
 */
export function playerPalette(player: Pick<Player, 'bonuscount'>): number {
  if (player.bonuscount) {
    let palette = (player.bonuscount + 7) >> 3;
    if (palette >= NUMBONUSPALS) palette = NUMBONUSPALS - 1;
    return palette + STARTBONUSPALS;
  }
  return 0;
}
