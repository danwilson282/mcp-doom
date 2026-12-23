// The designers' target time for each level, in seconds. Data ported from
// linuxdoom-1.10's g_game.c (`pars`, `cpars`), Copyright (C) 1993-1996 id
// Software, Inc., GPL-2.0.
import { mapNumber } from './mapOrder';

/** By episode, then map. */
const pars: readonly (readonly number[])[] = [
  [30, 75, 120, 90, 165, 180, 180, 30, 165],
  [90, 90, 90, 120, 90, 360, 240, 30, 170],
  [90, 45, 90, 150, 90, 90, 165, 30, 135],
];
/** MAP01 to MAP32. */
const cpars: readonly number[] = [
  30, 90, 120, 120, 90, 150, 120, 120, 270, 90,
  210, 150, 150, 150, 210, 150, 420, 150, 210, 150,
  240, 150, 180, 150, 150, 300, 330, 420, 300, 180,
  120, 30,
];

/**
 * The par time of `map` in seconds, or null if it has none. Episode 4 has
 * none: vanilla never gave it any, and leaves them off its screen.
 */
export function parTime(map: string): number | null {
  const episode = /^E(\d)M/.exec(map)?.[1];
  const table = episode ? pars[Number(episode) - 1] : cpars;
  return table?.[mapNumber(map) - 1] ?? null;
}
