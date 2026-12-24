// How floors and walls look, in plain words, as looks.ts does for things.
// Written from the pictures in Freedoom and the shareware WAD, which are
// alike enough to share a list. What isn't here is a plain floor or wall.
import { SWITCH_LIST } from '../../core/sim/specials/switches';

/** Floors worth mentioning: the first that matches the flat's name. Whether it hurts is for the agent to find out. */
export const FLOORS: readonly (readonly [RegExp, string])[] = [
  [/^NUKAGE/, 'green liquid'],
  [/^[FS]WATER/, 'blue liquid'],
  [/^BLOOD/, 'red liquid'],
  [/^LAVA/, 'fiery orange liquid'],
  [/^SLIME0[1-8]/, 'brown liquid'],
  [/^(SLIME09|SLIME1[0-2]|RROCK0[125678])/, 'rock with glowing red cracks'],
];

/** Every switch's picture, pressed or not. */
const SWITCHES = new Set(SWITCH_LIST.flatMap(([off, on]) => [off, on]));
/** Doors' pictures. Not the strips down a door's sides (DOORSTOP, DOORTRAK, and the coloured DOORBLU, DOORRED, DOORYEL). */
const DOORS = /^((BIG|SPC|ICK|AQ|EXIT|TNT|ZEL)DOOR|DOOR(1|3|HI)$|ZDOOR|M_[RY]DOOR)/;
const BARS = /BARS|GRATE/;

export type SurfaceKind = 'door' | 'switch' | 'bars' | 'wall';

/**
 * What a wall with this picture looks like. By its picture only: a secret
 * door is painted as a wall, so it's a wall. Maps write names in either case.
 */
export function wallLook(texture: string): SurfaceKind {
  const name = texture.toUpperCase();
  if (SWITCHES.has(name)) return 'switch';
  if (DOORS.test(name)) return 'door';
  return BARS.test(name) ? 'bars' : 'wall';
}

/** What a floor with this flat looks like, or null for a plain one. */
export const floorLook = (flat: string): string | null => FLOORS.find(([name]) => name.test(flat.toUpperCase()))?.[1] ?? null;
