// The tic overlay: a debug readout of the main loop, drawn as HTML over the
// canvas (the engine's own font arrives with the HUD in Lesson 49). It shows
// the sim clock, how fast it really runs, the cmd the keys produce, and the
// player's health, armour, items and secrets found so far, their ammo,
// weapons, running power-ups, keys and last message (the status bar itself
// is Lesson 50's, the HUD's messages Lesson 49's, the end-of-level tally
// Lesson 52's).
import type { TicCmd } from '../../core/game';

/**
 * Measures tics and frames per second since it started (or was reset),
 * refreshing the reading once a second. The tic rate should read 35.0 on any
 * display; the frame rate is whatever the display refreshes at.
 *
 * It averages from a fixed start, like TicClock counts from one: a fresh
 * one-second window would hold 35 or 36 tics depending on where its edges
 * fall between frames, and read 34.7 or 35.7 for a loop running at exactly 35.
 */
export class RateMeter {
  ticRate: number | null = null;
  frameRate: number | null = null;
  private start: number | null = null;
  private startTic = 0;
  private frames = 0;
  private lastReading = 0;

  /** Call once per frame with the time and the game's tic count. */
  frame(now: number, gametic: number): void {
    if (this.start === null) {
      this.start = now;
      this.startTic = gametic;
      this.frames = 0;
      this.lastReading = now;
      return;
    }
    this.frames++;
    if (now - this.lastReading < 1000) return;
    const elapsed = now - this.start;
    this.ticRate = ((gametic - this.startTic) * 1000) / elapsed;
    this.frameRate = (this.frames * 1000) / elapsed;
    this.lastReading = now;
  }

  reset(): void {
    this.ticRate = null;
    this.frameRate = null;
    this.start = null;
  }
}

export interface OverlayState {
  gametic: number;
  ticRate: number | null;
  frameRate: number | null;
  paused: boolean;
  cmd: TicCmd;
  /** Player 1's health and armour points, and items found of the level's total: left out with no level. */
  stats?: { health: number; armor: number; items: number; totalitems: number } | null;
  /** Player 1's secrets found, of the level's total: left out with no level. */
  secrets?: { found: number; total: number } | null;
  /** Player 1's ammo (of the most they can carry), weapons owned, power-up counters, keys and last message: left out with no level. */
  kit?: {
    ammo: readonly number[];
    maxammo: readonly number[];
    weaponowned: readonly boolean[];
    powers: readonly number[];
    cards: readonly boolean[];
    message: string | null;
    /** The weapon in hand, and the one waiting to replace it (`wp_nochange`, 9, for none), by `wp_*`. */
    readyweapon?: number;
    pendingweapon?: number;
  } | null;
}

/** The ammo kinds, in `am_*` order. */
const AMMO_NAMES = ['bullets', 'shells', 'cells', 'rockets'];
/** The weapons, in `wp_*` order. */
const WEAPON_NAMES = ['fist', 'pistol', 'shotgun', 'chaingun', 'launcher', 'plasma', 'bfg', 'chainsaw', 'super-shotgun'];
/** The keys, in `it_*` order. */
const CARD_NAMES = ['blue card', 'yellow card', 'red card', 'blue skull', 'yellow skull', 'red skull'];
/** The power-ups, in `pw_*` order. */
const POWER_NAMES = ['invuln', 'berserk', 'invis', 'suit', 'map', 'goggles'];

export function overlayText(s: OverlayState): string {
  const rate = s.paused
    ? 'paused'
    : `${s.ticRate === null ? '…' : s.ticRate.toFixed(1)}   fps ${s.frameRate === null ? '…' : Math.round(s.frameRate)}`;
  const { forwardmove, sidemove, angleturn, buttons } = s.cmd;
  const lines = [
    `gametic   ${s.gametic}`,
    `tics/s    ${rate}`,
    `cmd  fwd ${forwardmove} side ${sidemove} turn ${angleturn} btn ${buttons}`,
  ];
  if (s.stats) {
    const { health, armor, items, totalitems } = s.stats;
    lines.push(`health    ${health}   armour ${armor}   items ${items}/${totalitems}`);
  }
  if (s.secrets) lines.push(`secrets   ${s.secrets.found}/${s.secrets.total}`);
  if (s.kit) {
    const { ammo, maxammo, weaponowned, powers, cards, message } = s.kit;
    lines.push(`ammo      ${AMMO_NAMES.map((name, i) => `${name} ${ammo[i]}/${maxammo[i]}`).join('   ')}`);
    lines.push(`weapons   ${WEAPON_NAMES.filter((_, i) => weaponowned[i]).join(' ')}`);
    const { readyweapon, pendingweapon } = s.kit;
    if (readyweapon !== undefined) {
      const next = pendingweapon !== undefined ? WEAPON_NAMES[pendingweapon] : undefined;
      lines.push(`in hand   ${WEAPON_NAMES[readyweapon]}${next ? ` → ${next}` : ''}`);
    }
    const keys = CARD_NAMES.filter((_, i) => cards[i]);
    lines.push(`keys      ${keys.length ? keys.join('   ') : 'none'}`);
    const running = POWER_NAMES.flatMap((name, i) => (powers[i] ? [`${name} ${powers[i]}`] : []));
    if (running.length) lines.push(`powers    ${running.join('   ')}`);
    // Nothing clears it yet: the HUD shows a message for a few seconds (Lesson 49).
    if (message) lines.push(`message   ${message}`);
  }
  return lines.join('\n');
}
