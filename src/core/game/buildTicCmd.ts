// Held keys → one tic's TicCmd. The rules of our G_BuildTiccmd (g_game.c).
//
// Vanilla reads `gamekeydown[]` directly. We take an abstract set of held
// *game* keys instead, so the rule stays pure: the browser decides which
// physical key means "forward" (platform/browser/input.ts), this decides what
// "forward" means in map units.
import { BT_ATTACK, BT_CHANGE, BT_USE, BT_WEAPONSHIFT, emptyTicCmd, type TicCmd } from './ticcmd';

/** The actions a key can be bound to (vanilla's `key_up`, `key_strafe`, …). */
export interface GameKeys {
  forward: boolean;
  backward: boolean;
  turnLeft: boolean;
  turnRight: boolean;
  strafeLeft: boolean;
  strafeRight: boolean;
  /** Held: the turn keys strafe instead of turning. */
  strafe: boolean;
  /** Held: run. */
  speed: boolean;
  fire: boolean;
  use: boolean;
  /** The weapon keys, 1–8 (vanilla's `gamekeydown['1' + i]`). */
  weapon1: boolean;
  weapon2: boolean;
  weapon3: boolean;
  weapon4: boolean;
  weapon5: boolean;
  weapon6: boolean;
  weapon7: boolean;
  weapon8: boolean;
}

/**
 * The weapon keys in order: the i-th asks for weapon number i. VANILLA
 * QUIRK: G_BuildTiccmd loops to NUMWEAPONS − 1, so there are eight, and the
 * 8 key asks for the chainsaw (7) directly. The super shotgun (8) has no key.
 */
export const WEAPON_KEYS = ['weapon1', 'weapon2', 'weapon3', 'weapon4', 'weapon5', 'weapon6', 'weapon7', 'weapon8'] as const;

export function noKeys(): GameKeys {
  return {
    forward: false,
    backward: false,
    turnLeft: false,
    turnRight: false,
    strafeLeft: false,
    strafeRight: false,
    strafe: false,
    speed: false,
    fire: false,
    use: false,
    weapon1: false,
    weapon2: false,
    weapon3: false,
    weapon4: false,
    weapon5: false,
    weapon6: false,
    weapon7: false,
    weapon8: false,
  };
}

/** Forward speed per tic, [walk, run]. */
export const FORWARDMOVE = [0x19, 0x32] as const;
/** Sideways speed per tic, [walk, run]: a little slower than forward. */
export const SIDEMOVE = [0x18, 0x28] as const;
/** Turn per tic (upper 16 bits of a BAM angle), [walk, run, slow]. */
export const ANGLETURN = [640, 1280, 320] as const;
/** For this many tics after a turn key goes down (minus one), turn at the slow speed. */
export const SLOWTURNTICS = 6;
/** The fastest a cmd may move in either axis: running speed. */
export const MAXPLMOVE = FORWARDMOVE[1];

/**
 * Builds one TicCmd per tic from the keys held that tic. It's a class, not a
 * function, because of one piece of state: how long a turn key has been held
 * (`turnheld`), for vanilla's two-stage keyboard turning.
 */
export class TicCmdBuilder {
  private turnheld = 0;

  build(keys: GameKeys): TicCmd {
    const cmd = emptyTicCmd();
    const speed = keys.speed ? 1 : 0;
    let forward = 0;
    let side = 0;

    // Two-stage turning: tap to aim precisely, hold to spin.
    if (keys.turnLeft || keys.turnRight) this.turnheld++;
    else this.turnheld = 0;
    const tspeed = this.turnheld < SLOWTURNTICS ? 2 : speed;

    if (keys.strafe) {
      if (keys.turnRight) side += SIDEMOVE[speed];
      if (keys.turnLeft) side -= SIDEMOVE[speed];
    } else {
      // Angles grow counterclockwise, so turning right subtracts.
      if (keys.turnRight) cmd.angleturn -= ANGLETURN[tspeed];
      if (keys.turnLeft) cmd.angleturn += ANGLETURN[tspeed];
    }

    if (keys.forward) forward += FORWARDMOVE[speed];
    if (keys.backward) forward -= FORWARDMOVE[speed];
    if (keys.strafeRight) side += SIDEMOVE[speed];
    if (keys.strafeLeft) side -= SIDEMOVE[speed];

    if (keys.fire) cmd.buttons |= BT_ATTACK;
    if (keys.use) cmd.buttons |= BT_USE;

    // A weapon key: ask for that weapon. Only the lowest held counts.
    // Whether it's owned, and the chainsaw and super shotgun swaps, are the
    // sim's business (playerThink).
    const weapon = WEAPON_KEYS.findIndex((key) => keys[key]);
    if (weapon >= 0) cmd.buttons |= BT_CHANGE | (weapon << BT_WEAPONSHIFT);

    // VANILLA QUIRK: the strafe modifier and a strafe key both add SIDEMOVE,
    // so holding both could reach 80. Clamping to MAXPLMOVE caps it at
    // running speed (vanilla clamps here because the mouse can add more too).
    cmd.forwardmove = clamp(forward, MAXPLMOVE);
    cmd.sidemove = clamp(side, MAXPLMOVE);
    return cmd;
  }
}

function clamp(v: number, max: number): number {
  return v > max ? max : v < -max ? -max : v;
}
