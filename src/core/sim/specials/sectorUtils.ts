// Questions about a sector's neighbours, for the things that move floors
// and ceilings. Our slice of p_spec.c (getNextSector,
// P_FindLowestFloorSurrounding, P_FindLowestCeilingSurrounding,
// P_FindSectorFromLineTag). Lesson 38b adds the floor-height searches
// floors need.
import { type Line, ML_TWOSIDED, type Sector } from '../../map/types';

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
 * Each sector tagged `tag`, in sector order: the sectors a switch or
 * walk-over line with that tag acts on. Our `P_FindSectorFromLineTag`
 * (p_spec.c), which returns one sector number per call (pass the last one
 * back to get the next); a generator is the same loop.
 *
 * VANILLA QUIRK: nothing stops a tag of 0, which matches every untagged
 * sector. A tag-0 switch on a remote-door special opens every untagged
 * sector as a door (the "tag 0 bug" mappers learn to avoid).
 */
export function* sectorsWithTag(sectors: readonly Sector[], tag: number): Generator<Sector> {
  for (const sector of sectors) if (sector.tag === tag) yield sector;
}
