// How much an agent can do in one turn. Tunable: change the numbers freely.
import { ANGLETURN } from '../../core/game';

/** The most tics a turn lasts with no monster in view when it starts: two seconds. */
export const MAX_TICS = 70;
/** The most with one in view: half a second. */
export const MAX_TICS_IN_DANGER = 17;
/** The fastest a slip can turn, a tic: as fast as the turn keys do while running, about 7 degrees. (A mouse can go faster.) */
export const MAX_TURN = ANGLETURN[1];
/**
 * The darkest a thing can be drawn and still count as seen: a colormap, from
 * 0, full bright, to 31, black. Measured on Freedoom's maps: from about
 * here on, a thing's pixels differ from what's behind them by less than 10
 * in 255.
 */
export const DARKEST = 26;
/** The smallest a thing can be and still count as seen: pixels high, on the original's 320 by 200 screen. */
export const SMALLEST = 4;
/** The most characters the things in view may take: about 150 tokens. */
export const THINGS_CHARS = 600;
/** How many of the things that look alike get a place each. The rest are only counted. */
export const PLACES = { missile: 4, monster: 6, item: 2, other: 2, corpse: 1 } as const;
