// Which palette the screen is shown through: the status bar's screen
// flashes. Our ST_doPaletteStuff (st_stuff.c): the red flash when hurt,
// berserk's red fade, the gold pickup flash and the radiation suit's green. The core only picks
// a palette number; the platform swaps the colours (vanilla's I_SetPalette),
// so the framebuffer itself never changes.
import { NUMBONUSPALS, NUMREDPALS, RADIATIONPAL, STARTBONUSPALS, STARTREDPALS } from '../render/palette';
import { pw_ironfeet, pw_strength } from '../sim/items';
import type { Player } from '../sim/player';

/**
 * The PLAYPAL palette (0–13) to show `player`'s view through, the first
 * that applies:
 *
 * 1. Red, while the damage flash lasts (`damagecount` above 0), a step
 *    redder for every 8. Berserk's fade is red too: as if `12 - (counter >> 6)` tics of damage
 *    were left, so it starts 2 steps into the red palettes and is gone
 *    after 768 tics (about 22 seconds). The redder of the two shows.
 * 2. Gold, while the pickup flash lasts (`bonuscount` above 0), the
 *    brighter the more tics are left: every 8 tics of flash is one step up,
 *    rounding up, as far as the last one.
 * 3. Green (RADIATIONPAL) while the suit lasts, flickering in its last 128
 *    tics: then only while bit 3 of the counter is set, 8 tics on, 8 off.
 * 4. Otherwise palette 0.
 *
 * VANILLA QUIRK: rounding up means any flash is at least one step in, so the
 * faintest gold palette (9) is never shown: one pickup (6 tics) shows 10.
 */
export function playerPalette(player: Pick<Player, 'bonuscount' | 'damagecount' | 'powers'>): number {
  let cnt = player.damagecount;
  const strength = player.powers[pw_strength]!;
  if (strength) {
    // Slowly fade the berserk out.
    const bzc = 12 - (strength >> 6);
    if (bzc > cnt) cnt = bzc;
  }

  if (cnt) {
    let palette = (cnt + 7) >> 3;
    if (palette >= NUMREDPALS) palette = NUMREDPALS - 1;
    return palette + STARTREDPALS;
  }
  if (player.bonuscount) {
    let palette = (player.bonuscount + 7) >> 3;
    if (palette >= NUMBONUSPALS) palette = NUMBONUSPALS - 1;
    return palette + STARTBONUSPALS;
  }
  const ironfeet = player.powers[pw_ironfeet]!;
  if (ironfeet > 4 * 32 || ironfeet & 8) return RADIATIONPAL;
  return 0;
}
