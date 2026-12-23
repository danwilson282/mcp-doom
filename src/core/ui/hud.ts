// The heads-up display: the message line, and the map's title on the
// automap. Our hu_stuff.c. The chat line of network games isn't built.
import type { Framebuffer } from '../render/Framebuffer';
import type { Player } from '../sim/player';
import type { KeyEvent } from './events';
import { drawText, type Font } from './font';

/** How long a message stays (hu_stuff.h), in tics: 4 seconds. */
export const HU_MSGTIMEOUT = 4 * 35;

/** The row just below the automap title (`HU_TITLEY` is this less the font's height): the last above the status bar. */
const HU_TITLEBOTTOM = 167;

/**
 * What the automap calls a map: "level 7" for MAP07, "E1M3" for E1M3.
 *
 * Vanilla goes on with the map's name ("level 7: …"), from a list in the
 * program. Those are the names of the commercial game's maps, so they'd be
 * wrong for any other WAD's, and we leave them off.
 */
export function mapTitle(map: string): string {
  const n = /^MAP(\d\d)$/.exec(map)?.[1];
  return n ? `level ${Number(n)}` : map;
}

export class Hud {
  /** The message on screen, or null. */
  message: string | null = null;
  /** The last message, for showing it again. */
  private last: string | null = null;
  /** Tics it has left (`message_counter`). */
  private counter = 0;
  /** Show the next message whatever the options say (`message_dontfuckwithme`), and whether the one showing was such a one (`message_nottobefuckedwith`). */
  private forced = false;
  private held = false;
  /** The map's title, for the automap (`w_title`). */
  title = '';

  /** A level starts: no message, and a new title. Our `HU_Start`. */
  start(map: string): void {
    this.message = null;
    this.last = null;
    this.counter = 0;
    this.forced = false;
    this.held = false;
    this.title = mapTitle(map);
  }

  /**
   * One tic: counts down the message on screen, then takes a new one from
   * the player's mailbox, if there is one. A new message replaces the old
   * at once. Our `HU_Ticker`.
   *
   * With `showMessages` off, messages stay in the mailbox, but for a forced
   * one (`force`), which nothing replaces until its time is up.
   */
  ticker(player: Pick<Player, 'message'>, showMessages = true): void {
    if (this.counter && !--this.counter) {
      this.message = null;
      this.held = false;
    }
    if (player.message && (this.forced || (showMessages && !this.held))) {
      this.held = this.forced;
      this.forced = false;
      this.message = this.last = player.message;
      player.message = null;
      this.counter = HU_MSGTIMEOUT;
    }
  }

  /** The next message is about the messages themselves: show it even if they're off. */
  force(): void {
    this.forced = true;
  }

  /**
   * Offers the HUD a key: Enter shows the last message again. Returns
   * whether it took it. Our `HU_Responder`. (Vanilla takes Enter even with
   * no message yet; we leave it.)
   */
  responder({ type, key }: KeyEvent): boolean {
    if (type !== 'keydown' || key !== 'enter' || !this.last) return false;
    this.message = this.last;
    this.counter = HU_MSGTIMEOUT;
    return true;
  }

  /** Draws the message over the view, and the title if the view is the automap. Our `HU_Drawer`. */
  drawer(fb: Framebuffer, font: Font, automapactive: boolean): void {
    if (this.message) drawText(fb, font, 0, 0, this.message);
    if (automapactive) drawText(fb, font, 0, HU_TITLEBOTTOM - font.height, this.title);
  }
}
