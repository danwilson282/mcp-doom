// A command slip: what an agent wants to do, in words, and what that is in
// ticcmds. Our `G_BuildTiccmd` (g_game.c), for a player who types instead of
// holding keys.
//
//   forward 10, left 90 + fire, use
//
// A comma means "then", a plus means "at the same time". Turns are in
// degrees, everything else in tics.
import { BT_ATTACK, BT_USE, emptyTicCmd, FORWARDMOVE, SIDEMOVE, type TicCmd } from '../core/game';
import { BT_CHANGE, BT_WEAPONSHIFT } from '../core/game/ticcmd';
import { MAX_TICS, MAX_TURN } from './config/limits';

/** A slip that makes no sense. The message is for the agent: what's wrong, and what to write instead. */
export class SlipError extends Error {
  override readonly name = 'SlipError';
}

/** The weapon keys, 1 to 8, by name. There's none for the super shotgun: the shotgun's swaps between the two (`changeWeapon`). In the order of `wp_*`. */
export const WEAPONS = ['fist', 'pistol', 'shotgun', 'chaingun', 'rocket-launcher', 'plasma-gun', 'bfg', 'chainsaw'];

type Pace = 0 | 1;

interface ActionInfo {
  /** What comes after the name. */
  readonly takes: 'tics' | 'degrees' | 'weapon' | 'nothing';
  /** The action it can't be done together with. */
  readonly opposite?: string;
  /** For the agent's briefing. */
  readonly help: string;
  /** Adds this action to a tic's cmd. */
  readonly press?: (cmd: TicCmd, pace: Pace) => void;
}

const move = (field: 'forwardmove' | 'sidemove', speeds: readonly [number, number], sign: 1 | -1) => (cmd: TicCmd, pace: Pace): void => {
  cmd[field] = sign * speeds[pace];
};

/** Everything a slip can say. */
export const ACTIONS: Readonly<Record<string, ActionInfo>> = {
  forward: { takes: 'tics', opposite: 'back', help: 'forward 10: run forward for 10 tics', press: move('forwardmove', FORWARDMOVE, 1) },
  back: { takes: 'tics', opposite: 'forward', help: 'back 10: run backwards', press: move('forwardmove', FORWARDMOVE, -1) },
  'strafe-left': { takes: 'tics', opposite: 'strafe-right', help: 'strafe-left 10: sidestep left, still facing the same way', press: move('sidemove', SIDEMOVE, -1) },
  'strafe-right': { takes: 'tics', opposite: 'strafe-left', help: 'strafe-right 10: sidestep right', press: move('sidemove', SIDEMOVE, 1) },
  left: { takes: 'degrees', opposite: 'right', help: 'left 90: turn left 90 degrees, about 7 a tic' },
  right: { takes: 'degrees', opposite: 'left', help: 'right 90: turn right 90 degrees' },
  fire: {
    takes: 'tics',
    help: 'fire 5: hold the trigger for 5 tics',
    press: (cmd) => {
      cmd.buttons |= BT_ATTACK;
    },
  },
  use: { takes: 'nothing', help: 'use: open the door or press the switch in front of you (2 tics)' },
  weapon: { takes: 'weapon', help: `weapon shotgun: change weapon, one of ${WEAPONS.join(', ')} (1 tic, then it takes a moment to come up)` },
  walk: { takes: 'nothing', help: 'forward 10 + walk: walk instead of running, for ledges' },
  wait: { takes: 'tics', help: 'wait 10: do nothing for 10 tics' },
};

/** One action of a step, read but not yet turned into cmds. */
interface Action {
  readonly name: string;
  readonly info: ActionInfo;
  /** Tics or degrees, or null if it didn't say. */
  readonly amount: number | null;
  /** Which weapon key, for `weapon`. */
  readonly key: number;
}

/** 360 degrees is 0x10000 in a cmd's `angleturn`. */
const TURN_UNITS = 0x10000 / 360;
const MAX_DEGREES = 360;

function parseAction(text: string): Action {
  const [name = '', value, ...rest] = text.split(/\s+/);
  const info = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : undefined;
  if (!info) throw new SlipError(`there's no action called "${name}"; use ${Object.keys(ACTIONS).join(', ')}`);
  if (rest.length) throw new SlipError(`can't read "${text}"; put a comma between steps, or a + between things to do at once`);
  const action = { name, info, amount: null, key: 0 };
  if (info.takes === 'nothing') {
    if (value !== undefined) throw new SlipError(`"${name}" takes no number`);
    return action;
  }
  if (info.takes === 'weapon') {
    const key = WEAPONS.indexOf(value ?? '');
    if (value === 'super-shotgun') throw new SlipError('"weapon shotgun" gets the super shotgun if you have it, and again gets the plain one');
    if (key < 0) throw new SlipError(`${value === undefined ? 'which weapon?' : `there's no weapon called "${value}"`}; use ${WEAPONS.join(', ')}`);
    return { ...action, key };
  }
  if (value === undefined) return action;
  const max = info.takes === 'degrees' ? MAX_DEGREES : MAX_TICS;
  if (!/^\d+$/.test(value)) throw new SlipError(`"${name}" needs a whole number of ${info.takes}, not "${value}"`);
  const amount = Number(value);
  if (amount < 1 || amount > max) throw new SlipError(`"${name}" takes from 1 to ${max} ${info.takes}, not ${value}`);
  return { ...action, amount };
}

/** How many tics the action asks for, or null for as long as the rest of its step. */
function length({ name, info, amount }: Action): number | null {
  if (name === 'use') return 2;
  if (name === 'weapon') return 1;
  if (info.takes === 'degrees') return Math.ceil(Math.round(amount! * TURN_UNITS) / MAX_TURN);
  return amount;
}

/** One step's cmds: its actions all start together, and it lasts as long as the longest. */
function stepToCmds(text: string): TicCmd[] {
  if (!text) throw new SlipError('it\'s empty; write something like "forward 10"');
  const actions = text.split('+').map((part) => parseAction(part.trim()));
  const names = actions.map(({ name }) => name);
  for (const { name, info, amount } of actions) {
    if (names.indexOf(name) !== names.lastIndexOf(name)) throw new SlipError(`"${name}" is there twice; use a comma to do it again afterwards`);
    if (info.opposite && names.includes(info.opposite)) throw new SlipError(`can't go ${name} and ${info.opposite} at the same time`);
    if (info.takes === 'degrees' && amount === null) throw new SlipError(`"${name}": how many degrees? For example "${name} 90"`);
  }
  const walking = names.includes('walk');
  if (walking && names.length === 1) throw new SlipError('"walk" is a way of moving: write "forward 10 + walk"');
  const tics = Math.max(0, ...actions.map((action) => length(action) ?? 0));
  const vague = actions.find(({ info }) => info.takes === 'tics') ?? actions[0]!;
  if (tics === 0) throw new SlipError(`"${vague.name}": how many tics? For example "${vague.name} 10"`);

  const cmds = Array.from({ length: tics }, emptyTicCmd);
  for (const action of actions) {
    const { name, info, amount, key } = action;
    if (info.takes === 'degrees') {
      // Full speed, then whatever is left, so the total comes out exact.
      let left = Math.round(amount! * TURN_UNITS);
      for (let i = 0; left > 0; i++) {
        const turn = Math.min(left, MAX_TURN);
        cmds[i]!.angleturn = name === 'left' ? turn : -turn;
        left -= turn;
      }
    }
    // The game counts presses, not tics held (`usedown`), so let go first:
    // use may have been down in the tic before, and is when a level starts.
    if (name === 'use') cmds[1]!.buttons |= BT_USE;
    if (name === 'weapon') cmds[0]!.buttons |= BT_CHANGE | (key << BT_WEAPONSHIFT);
    if (info.press) for (const cmd of cmds.slice(0, length(action) ?? tics)) info.press(cmd, walking ? 0 : 1);
  }
  return cmds;
}

/** The slip's ticcmds, one a tic. Throws a `SlipError` if any of it makes no sense, so a slip never runs half way to a mistake. */
export function slipToCmds(slip: string): TicCmd[] {
  if (!slip.trim()) throw new SlipError('the slip is empty; write something like "forward 10, left 90 + fire"');
  const cmds = slip
    .toLowerCase()
    .split(',')
    .flatMap((step, i) => {
      try {
        return stepToCmds(step.trim());
      } catch (err) {
        throw err instanceof SlipError ? new SlipError(`step ${i + 1}: ${err.message}`) : err;
      }
    });
  if (cmds.length > MAX_TICS) throw new SlipError(`the slip is ${cmds.length} tics long, and a turn is at most ${MAX_TICS}`);
  return cmds;
}
