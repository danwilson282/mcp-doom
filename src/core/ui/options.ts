// The player's settings: what the options menu changes. Vanilla keeps them
// as globals in m_menu.c and saves them in a file; ours last as long as the
// page.

export interface Options {
  /** How big the 3D view is, 3 to 11: 32 columns a block. 11 is 10's width with no status bar (`screenblocks`). */
  screenblocks: number;
  /** 0 to 9 (`mouseSensitivity`). */
  mouseSensitivity: number;
  /** Whether pickups and the like say so (`showMessages`). */
  showMessages: boolean;
}

export const MIN_SCREENBLOCKS = 3;
export const MAX_SCREENBLOCKS = 11;
export const MAX_SENSITIVITY = 9;

/** Vanilla's defaults, but for the view, which vanilla starts one size down with a border (9). */
export const defaultOptions = (): Options => ({ screenblocks: 10, mouseSensitivity: 5, showMessages: true });
