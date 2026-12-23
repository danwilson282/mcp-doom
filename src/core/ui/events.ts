// A key going down or up, as the menus, the HUD and the title see it. Our
// event_t (d_event.h), the keyboard's half.

/**
 * `key` is one of the names below, or the character the key types, in small
 * letters. (The game's own keys are different: what matters there is which
 * are *held*, once a tic. See `GameKeys`.)
 */
export interface KeyEvent {
  readonly type: 'keydown' | 'keyup';
  readonly key: NamedKey | (string & {});
}

/** The keys with a name instead of a character. */
export type NamedKey = 'up' | 'down' | 'left' | 'right' | 'enter' | 'escape' | 'backspace' | 'tab';
