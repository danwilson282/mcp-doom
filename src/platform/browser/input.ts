// The keyboard: which keys are held right now. Our half of the original's
// event handling (`gamekeydown[]` in g_game.c, fed by i_video.c's key events).
// Core's TicCmdBuilder turns the held game keys into a TicCmd once per tic.
import { type GameKeys, noKeys } from '../../core/game';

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
