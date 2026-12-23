// The keyboard and the mouse: which keys are held right now, and how far the
// mouse has moved. Our half of the original's
// event handling (`gamekeydown[]` in g_game.c, fed by i_video.c's key events).
// Core's TicCmdBuilder turns the held game keys into a TicCmd once per tic.
import { type GameKeys, type MouseMove, noKeys } from '../../core/game';
import type { KeyEvent, NamedKey } from '../../core/ui/events';

/** Physical key (`KeyboardEvent.code`) → the game key it presses. */
export type Bindings = Readonly<Record<string, keyof GameKeys>>;

/**
 * Vanilla's default controls. By `code` (the key's position) rather than `key`
 * (the character it types), so they sit in the same place on any layout, and
 * Shift doesn't turn `,` into `<`.
 */
export const DEFAULT_BINDINGS: Bindings = {
  ArrowUp: 'forward',
  ArrowDown: 'backward',
  ArrowLeft: 'turnLeft',
  ArrowRight: 'turnRight',
  Comma: 'strafeLeft',
  Period: 'strafeRight',
  AltLeft: 'strafe',
  AltRight: 'strafe',
  ShiftLeft: 'speed',
  ShiftRight: 'speed',
  ControlLeft: 'fire',
  ControlRight: 'fire',
  Space: 'use',
  Digit1: 'weapon1',
  Digit2: 'weapon2',
  Digit3: 'weapon3',
  Digit4: 'weapon4',
  Digit5: 'weapon5',
  Digit6: 'weapon6',
  Digit7: 'weapon7',
  Digit8: 'weapon8',
};

/** `KeyboardEvent.key` → core's name for it. */
const NAMED_KEYS: Readonly<Record<string, NamedKey>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'enter',
  Escape: 'escape',
  Backspace: 'backspace',
  Tab: 'tab',
};

/**
 * A key press as the menus see it, or null for one that isn't theirs: a key
 * on its own like Shift or F5, or a browser shortcut like Ctrl+R. By `key`,
 * not `code`: "press y" means the letter, wherever the layout puts it.
 */
export function toKeyEvent(type: KeyEvent['type'], e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey'>): KeyEvent | null {
  const named = NAMED_KEYS[e.key];
  if (named) return { type, key: named };
  if (e.key.length !== 1 || e.ctrlKey || e.metaKey) return null;
  return { type, key: e.key.toLowerCase() };
}

export class KeyboardInput {
  /** Physical keys held now. A set, so key repeat (keydown again) is harmless. */
  private readonly held = new Set<string>();

  constructor(private readonly bindings: Bindings = DEFAULT_BINDINGS) {}

  /** Records a keydown. Returns whether the key is bound (the shell then calls preventDefault). */
  keyDown(code: string): boolean {
    if (!(code in this.bindings)) return false;
    this.held.add(code);
    return true;
  }

  keyUp(code: string): void {
    this.held.delete(code);
  }

  /**
   * Releases every key. Call it on window blur: the keyup for a key released
   * while another window has focus never arrives, so the key would stay held.
   */
  clear(): void {
    this.held.clear();
  }

  /** The game keys held now: what TicCmdBuilder reads each tic. */
  keys(): GameKeys {
    const keys = noKeys();
    for (const code of this.held) keys[this.bindings[code]!] = true;
    return keys;
  }
}

/** Mouse button (`MouseEvent.button`) → the game key it presses: vanilla's defaults. */
const BUTTONS: Readonly<Record<number, keyof GameKeys>> = { 0: 'fire', 1: 'forward', 2: 'strafe' };

/** The mouse, while the page has hold of it. */
export class MouseInput {
  private x = 0;
  private y = 0;
  private readonly held = new Set<number>();

  /**
   * Adds a movement in pixels (`movementX`, `movementY`). A browser sends
   * many per tic; vanilla's driver was asked once. Four counts a pixel, and
   * up is positive, as in i_video.c.
   */
  move(dx: number, dy: number): void {
    this.x += dx * 4;
    this.y -= dy * 4;
  }

  down(button: number): void {
    this.held.add(button);
  }

  up(button: number): void {
    this.held.delete(button);
  }

  /** Forgets everything: the page has lost the mouse. */
  clear(): void {
    this.x = 0;
    this.y = 0;
    this.held.clear();
  }

  /** The movement since the last call. */
  take(): MouseMove {
    const move = { x: Math.trunc(this.x), y: Math.trunc(this.y) };
    this.x = 0;
    this.y = 0;
    return move;
  }

  /** These keys, and the ones the buttons press. */
  addTo(keys: GameKeys): GameKeys {
    const all = { ...keys };
    for (const button of this.held) {
      const key = BUTTONS[button];
      if (key) all[key] = true;
    }
    return all;
  }
}
