// How a finished run is marked. Tunable: change the numbers freely, but
// scores from before and after a change can't be compared.

/** How many points each part is worth. They make 100. */
export const WEIGHTS = { kills: 45, time: 30, health: 25 } as const;
/** Time earns all its points at par, and none at this many times par. */
export const SLOWEST = 6;
/** The par, in seconds, of a map that has none. */
export const DEFAULT_PAR = 180;
/** The health that earns all its points. More earns no more. */
export const FULL_HEALTH = 100;
/** Each death multiplies the score by this: the agent had its earlier attempts to learn from. */
export const DEATH_FACTOR = 0.85;

// How hard it was multiplies the mark, as in diving. Difficulty 3 on the
// first map is 1.
/** By difficulty, easiest first. */
export const DIFFICULTY_FACTORS = [0.5, 0.75, 1, 1.5, 2] as const;
/** What the last map of the game multiplies by. The ones before it go up to that in even steps, from 1. */
export const LAST_LEVEL_FACTOR = 2;
