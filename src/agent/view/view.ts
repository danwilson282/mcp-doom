// The standard view: everything an agent is told each turn. What's on the
// status bar, the message at the top of the screen, the things in view and
// the room, in the order a player needs them.
import { type WeaponType, wp_supershotgun } from '../../core/sim';
import { MESSAGE_CHARS } from '../config/limits';
import type { Looks } from '../config/looks';
import type { Observation } from '../HeadlessGame';
import { WEAPONS } from '../slip';
import { thingsText } from './format';
import { roomText } from './roomText';

/** By `am_*`, as the status bar lists them. */
const AMMO = ['bullets', 'shells', 'cells', 'rockets'];
/** By `it_*`. */
const KEYS = ['blue card', 'yellow card', 'red card', 'blue skull', 'yellow skull', 'red skull'];

/** A weapon as slips name it. The one with no key of its own shares the shotgun's. */
const weaponName = (weapon: WeaponType): string => (weapon === wp_supershotgun ? 'super shotgun' : WEAPONS[weapon]!);

/** `brief` is for after a turn: it leaves out what the agent already knows, unless a message has just told it otherwise. */
export type Detail = 'full' | 'brief';

/** What the status bar shows. Ammo only if there's some. */
export function statusText({ stats }: Observation, detail: Detail = 'full'): string {
  const { health, armorpoints, readyweapon, weaponowned, ammo, cards } = stats;
  const brief = detail === 'brief';
  const others = brief ? [] : weaponowned.flatMap((owned, i) => (owned && i !== readyweapon ? [weaponName(i as WeaponType)] : []));
  const counts = AMMO.flatMap((name, i) => (ammo[i] ? [`${name} ${ammo[i]}`] : []));
  const keys = KEYS.filter((_, i) => cards[i]);
  return [
    `health ${health}`,
    `armor ${armorpoints}`,
    `holding ${weaponName(readyweapon)}${others.length ? ` (also ${others.join(', ')})` : ''}`,
    ...(counts.length ? counts : ['no ammo']),
    ...(keys.length ? [`keys: ${keys.join(', ')}`] : brief ? [] : ['no keys']),
  ].join(', ');
}

/** The whole view, as text: at most `VIEW_CHARS`. `looks` is the WAD's (`HeadlessGame#looks`). */
export function viewText(seen: Observation, looks: Looks, detail: Detail = 'full'): string {
  if (!seen.room) return 'the level is over';
  const status = seen.stats.health > 0 ? statusText(seen, detail) : 'you are dead';
  const message = seen.message ? `\nmessage: ${seen.message.slice(0, MESSAGE_CHARS)}` : '';
  return [status + message, `THINGS\n${thingsText(seen.things, looks)}`, `ROOM\n${roomText(seen.room)}`].join('\n\n');
}
