// The headless game (src/agent/HeadlessGame.ts), plus the one thing it needs
// Node for: writing its screen as a PNG file.
import { HeadlessGame, type HeadlessOptions } from '../../agent/HeadlessGame';
import { encodePng } from './png';

export class Session extends HeadlessGame {
  /** The screen now, as a PNG file's bytes (see `encodePng` for the scale). */
  screenshot(scaleX = 1, scaleY = scaleX): Uint8Array {
    const { framebuffer, palette } = this.screen();
    return encodePng(framebuffer, palette, scaleX, scaleY);
  }
}

/** Loads the WAD and starts a game. */
export const createSession = (options: HeadlessOptions): Session => new Session(options);
