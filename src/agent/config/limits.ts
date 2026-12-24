// How much an agent can do in one turn. Tunable: change the numbers freely.
import { ANGLETURN } from '../../core/game';

/** The most tics a turn lasts with no monster in view when it starts: two seconds. */
export const MAX_TICS = 70;
/** The most with one in view: half a second. */
export const MAX_TICS_IN_DANGER = 17;
/** The fastest a slip can turn, a tic: as fast as the turn keys do while running, about 7 degrees. (A mouse can go faster.) */
export const MAX_TURN = ANGLETURN[1];
