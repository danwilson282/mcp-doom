// Questions about a sector's neighbours, for the things that move floors
// and ceilings. Our slice of p_spec.c (getNextSector, P_FindLowestFloor-
// Surrounding, P_FindHighestFloorSurrounding, P_FindNextHighestFloor,
// P_FindLowestCeilingSurrounding, P_FindMinSurroundingLight,
// P_FindSectorFromLineTag).
import { type Line, ML_TWOSIDED, type Sector } from '../../map/types';
import { FRACUNIT } from '../../math/fixed';

/**
 * The sector on the other side of `line` from `sec`, or null if the line
 * is one-sided. Our `getNextSector` (p_spec.c). Vanilla goes by the
 * ML_TWOSIDED flag, not by whether a back side exists.
 */
export function getNextSector(line: Pick<Line, 'flags' | 'frontsector' | 'backsector'>, sec: Sector): Sector | null {
  if (!(line.flags & ML_TWOSIDED)) return null;
  return line.frontsector === sec ? line.backsector : line.frontsector;
}

/**
 * The lowest floor among `sec` and the sectors that share a line with it
 * (fixed). Our `P_FindLowestFloorSurrounding` (p_spec.c). A lift goes down
 * to this. Unlike the ceiling search it starts from the sector's own
 * floor, so it's never higher than that.
 */
export function findLowestFloorSurrounding(sec: Sector): number {
  let floor = sec.floorheight;
  for (const check of sec.lines) {
    const other = getNextSector(check, sec);
    if (other && other.floorheight < floor) floor = other.floorheight;
  }
  return floor;
}

/**
 * The highest floor among the sectors that share a line with `sec` (fixed).
 * Our `P_FindHighestFloorSurrounding` (p_spec.c). The usual "lower floor"
 * goes down to this; unlike the lowest-floor search it ignores the
 * sector's own floor, so it can be *above* it (and the floor then rises).
 *
 * VANILLA QUIRK: the search starts at −500 rather than at the lowest
 * possible height, so a sector whose neighbours are all below −500 gets
 * −500, wherever it is.
 */
export function findHighestFloorSurrounding(sec: Sector): number {
  let floor = -500 * FRACUNIT;
  for (const check of sec.lines) {
    const other = getNextSector(check, sec);
    if (other && other.floorheight > floor) floor = other.floorheight;
  }
  return floor;
}

/** How many higher floors `findNextHighestFloor` collects before it stops looking (p_spec.c). */
export const MAX_ADJOINING_SECTORS = 20;

/**
 * The lowest neighbouring floor above `currentheight` (fixed), or
 * `currentheight` itself if there's none: "the next step up". Our
 * `P_FindNextHighestFloor` (p_spec.c), which collects the higher floors in
 * a fixed array and then takes the smallest.
 *
 * VANILLA QUIRK: the array holds MAX_ADJOINING_SECTORS (20) and it counts
 * *lines*, not sectors: a neighbour seen through five lines takes five
 * slots. Once full it stops (linuxdoom prints "Sector with more than 20
 * adjoining sectors"), so later lines' floors are never considered.
 */
export function findNextHighestFloor(sec: Sector, currentheight: number): number {
  const heightlist: number[] = [];
  for (const check of sec.lines) {
    const other = getNextSector(check, sec);
    if (!other) continue;
    if (other.floorheight > currentheight) heightlist.push(other.floorheight);
    if (heightlist.length >= MAX_ADJOINING_SECTORS) break;
  }
  if (!heightlist.length) return currentheight;
  return Math.min(...heightlist);
}

/**
 * The lowest ceiling among the sectors that share a line with `sec`
 * (fixed), or MAXINT if it has none. Our `P_FindLowestCeilingSurrounding`
 * (p_spec.c). A door opens to this, less 4 units.
 */
export function findLowestCeilingSurrounding(sec: Sector): number {
  let height = 0x7fffffff;
  for (const check of sec.lines) {
    const other = getNextSector(check, sec);
    if (other && other.ceilingheight < height) height = other.ceilingheight;
  }
  return height;
}

/**
 * The highest ceiling of the sectors next to `sec`, not counting its own
 * (fixed). Our `P_FindHighestCeilingSurrounding` (p_spec.c). A
 * raise-to-highest ceiling goes here.
 *
 * VANILLA QUIRK: it starts at 0, not the lowest possible height, so if
 * every neighbour's ceiling is below 0 the answer is 0.
 */
export function findHighestCeilingSurrounding(sec: Sector): number {
  let height = 0;
  for (const check of sec.lines) {
    const other = getNextSector(check, sec);
    if (other && other.ceilingheight > height) height = other.ceilingheight;
  }
  return height;
}

/**
 * The darkest light among the sectors next to `sec`, starting from `max`:
 * never brighter than that. Our `P_FindMinSurroundingLight` (p_spec.c).
 * A flickering or glowing light dims to this, so the mapper sets the range
 * by lighting the room next door.
 */
export function findMinSurroundingLight(sec: Sector, max: number): number {
  let min = max;
  for (const line of sec.lines) {
    const check = getNextSector(line, sec);
    if (check && check.lightlevel < min) min = check.lightlevel;
  }
  return min;
}

/**
 * The number of the first sector after sector `start` tagged `tag`, or −1
 * if there's none. Our `P_FindSectorFromLineTag` (p_spec.c): pass −1 to
 * start, then the last answer back to get the next. Most callers want
 * `sectorsWithTag`; the stairs builder needs this form, because it changes
 * where the search carries on from.
 */
export function findSectorFromLineTag(sectors: readonly Sector[], tag: number, start: number): number {
  for (let i = start + 1; i < sectors.length; i++) if (sectors[i]!.tag === tag) return i;
  return -1;
}

/**
 * Each sector tagged `tag`, in sector order: the sectors a switch or
 * walk-over line with that tag acts on. `findSectorFromLineTag` as a loop.
 *
 * VANILLA QUIRK: nothing stops a tag of 0, which matches every untagged
 * sector. A tag-0 switch on a remote-door special opens every untagged
 * sector as a door (the "tag 0 bug" mappers learn to avoid).
 */
export function* sectorsWithTag(sectors: readonly Sector[], tag: number): Generator<Sector> {
  for (let i = -1; (i = findSectorFromLineTag(sectors, tag, i)) >= 0; ) yield sectors[i]!;
}
