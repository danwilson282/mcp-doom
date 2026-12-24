// The things in view, as text. A language model pays for every word, both
// to read it and to keep it, so: danger first, one line for things that
// look alike, round numbers, and a limit on the whole.
import { MF_MISSILE, mobjinfo } from '../../core/sim';
import { PLACES, THINGS_CHARS } from '../config/limits';
import { BODY, FREEDOOM_LOOKS, type Looks, ORIGINAL_LOOKS } from '../config/looks';
import type { VisibleThing } from './things';

/** In the order they're told. */
const KINDS: readonly VisibleThing['kind'][] = ['missile', 'monster', 'item', 'other', 'corpse'];
/** A player walks up a step this high (`MAXSTEP`): no need to mention it. */
const STEP = 24;

/** The things that fly at you. */
const SHOTS = new Set(mobjinfo.filter(({ flags }) => flags & MF_MISSILE).map(({ name }) => name));

const NOTHING = 'nothing but the room';

const round = (n: number, to: number): number => Math.round(n / to) * to;

/** A distance as you'd say it: to the nearest 10, or 5 up close. */
export const approx = (n: number): number => round(n, n < 64 ? 5 : 10);

/** Which way, in a slip's words: "left 12" is what to write to face it. */
export function direction(bearing: number): string {
  const degrees = Math.round(Math.abs(bearing));
  return degrees === 0 ? 'ahead' : `${bearing > 0 ? 'left' : 'right'} ${degrees}`;
}

/** Where a thing is. */
function place({ distance, bearing, up }: VisibleThing): string {
  const height = Math.abs(up) > STEP ? ` ${up > 0 ? 'up' : 'down'} ${round(Math.abs(up), 10)}` : '';
  return `${approx(distance)} ${direction(bearing)}${height}`;
}

/** How things look in a WAD with these lumps. Freedoom's have one with its name on; anything else is taken to have the original's pictures. */
export const looksFor = (lumps: readonly string[]): Looks => (lumps.includes('FREEDOOM') ? FREEDOOM_LOOKS : { ...FREEDOOM_LOOKS, ...ORIGINAL_LOOKS });

function look({ type, kind }: VisibleThing, looks: Looks): string | null {
  if (kind === 'corpse') return BODY;
  // A shot that has hit something is a flash, soon gone.
  if (kind === 'other' && SHOTS.has(type)) return null;
  return looks[type] ?? null;
}

/** A group of things that look alike, nearest first: "2 x brown spiky creature: 100 ahead; 200 left 9". */
function line(words: string, group: readonly VisibleThing[]): string {
  const places = PLACES[group[0]!.kind];
  const listed = group.slice(0, places).map(place);
  if (group.length > places) listed.push('...');
  return `${group.length > 1 ? `${group.length} x ` : ''}${words}: ${listed.join('; ')}`;
}

/**
 * What an agent is told about the things in view (`thingsInView`, nearest
 * first): a line for each look, at most `THINGS_CHARS` in all. `looks` is
 * the WAD's (`looksFor`).
 */
export function thingsText(things: readonly VisibleThing[], looks: Looks = FREEDOOM_LOOKS): string {
  const groups = new Map<string, VisibleThing[]>();
  for (const kind of KINDS) {
    for (const thing of things) {
      const words = thing.kind === kind ? look(thing, looks) : null;
      if (words === null) continue;
      const group = groups.get(words);
      if (group) group.push(thing);
      else groups.set(words, [thing]);
    }
  }
  if (groups.size === 0) return NOTHING;

  const lines: string[] = [];
  /** Room for the last line, "and 123 more things". */
  let room = THINGS_CHARS - 24;
  let left = [...groups.values()].reduce((sum, { length }) => sum + length, 0);
  for (const [words, group] of groups) {
    const text = line(words, group);
    if (text.length + 1 > room) break;
    lines.push(text);
    room -= text.length + 1;
    left -= group.length;
  }
  if (left > 0) lines.push(`and ${left} more thing${left === 1 ? '' : 's'}`);
  return lines.join('\n');
}
