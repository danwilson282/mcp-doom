// Moving floors: a sector's floor goes to a height picked from its
// neighbours, and stays there. Our p_floor.c (floormove_t, T_MoveFloor,
// EV_DoFloor, EV_BuildStairs).
import { startSound } from '../../audio/sounds';
import { type Line, ML_TWOSIDED, type Sector } from '../../map/types';
import { FRACUNIT } from '../../math/fixed';
import type { World } from '../spawn';
import { Thinker } from '../thinkers';
import type { DoorWorld } from './doors';
import { movePlane } from './movePlane';
import {
  findHighestFloorSurrounding,
  findLowestCeilingSurrounding,
  findLowestFloorSurrounding,
  findNextHighestFloor,
  findSectorFromLineTag,
  getNextSector,
  sectorsWithTag,
} from './sectorUtils';

/** A floor's base speed (p_spec.h): 1 map unit a tic. */
export const FLOORSPEED = FRACUNIT;

/** What a floor does (`floor_e`), the ones built so far. */
export type FloorType =
  /** Down to the highest floor around. */
  | 'lowerFloor'
  /** Down to the lowest floor around (its own included). */
  | 'lowerFloorToLowest'
  /** Down to 8 above the highest floor around, 4 times as fast. */
  | 'turboLower'
  /** Up to the lowest ceiling around (never past its own). */
  | 'raiseFloor'
  /** `raiseFloor`, but stopping 8 short, and crushing what's on it. */
  | 'raiseFloorCrush'
  /** Up to the next floor up. */
  | 'raiseFloorToNearest'
  /** `raiseFloorToNearest`, 4 times as fast. */
  | 'raiseFloorTurbo'
  /** Up 24 units. */
  | 'raiseFloor24'
  /** Up 24 units, taking the flat and special of the switch's side. */
  | 'raiseFloor24AndChange'
  /** Up 512 units. */
  | 'raiseFloor512'
  /** Down to the lowest floor around, taking that neighbour's flat and special on arrival. */
  | 'lowerAndChange'
  /** Up by the height of the shortest lower texture on its two-sided lines. */
  | 'raiseToTexture';

/** What a floor needs from the world: what any mover needs, and the wall texture heights. */
export type FloorWorld = DoorWorld & Pick<World, 'textureheight'>;

/** The biggest int (`MAXINT`): raise to texture's "no texture yet" size. */
const MAXINT = 0x7fffffff;

/**
 * A floor on its way to `floordestheight`: our `floormove_t` and its
 * thinker function `T_MoveFloor` (p_floor.c). Filed in the sector's
 * `specialdata` while it runs. No waiting and no way back: it arrives,
 * frees the sector and leaves.
 */
export class FloorMove extends Thinker {
  /** 1 up, −1 down. */
  direction: 1 | -1 = 1;
  /** Where it stops (fixed). */
  floordestheight = 0;
  /** Map units a tic (fixed). */
  speed = FLOORSPEED;
  /** Keeps squeezing things in its way, and hurts them: the crushing floor. */
  crush = false;
  /** `lowerAndChange`: the flat and sector special the floor takes on arrival. */
  texture: string;
  newspecial: number;

  constructor(
    private readonly world: DoorWorld,
    readonly sector: Sector,
    /** `stairs` is a step of a staircase; `donutRaise` a donut's ring. */
    readonly type: FloorType | 'stairs' | 'donutRaise',
  ) {
    super();
    // VANILLA QUIRK: `lowerAndChange` sets `texture` but not `newspecial`
    // unless it finds a neighbour at the destination, leaving whatever was
    // in the freshly allocated memory. We take the sector's own.
    this.texture = sector.floorpic;
    this.newspecial = sector.special;
  }

  /** One tic: `T_MoveFloor`. */
  override think(): void {
    const res = movePlane(this.world, this.sector, this.speed, this.floordestheight, this.crush, 'floor', this.direction);
    if (!(this.world.leveltime & 7)) startSound(this.world, this.sector.soundorg, 'stnmov');
    // A floor that's blocked (`crushed`) just tries again next tic: no
    // reversing, unlike a door or a lift.
    if (res !== 'pastdest') return;

    this.sector.specialdata = null;
    if (this.direction === 1 && this.type === 'donutRaise') {
      this.sector.special = this.newspecial;
      this.sector.floorpic = this.texture;
    } else if (this.direction === -1 && this.type === 'lowerAndChange') {
      this.sector.special = this.newspecial;
      this.sector.floorpic = this.texture;
    }
    this.removed = true;
    startSound(this.world, this.sector.soundorg, 'pstop');
  }
}

/**
 * Starts a floor of `type` on every sector tagged like `line` that isn't
 * already moving. Returns true if it started at least one (what a switch
 * needs to know). Our `EV_DoFloor` (p_floor.c).
 */
export function evDoFloor(world: FloorWorld, line: Pick<Line, 'tag' | 'frontsector'>, type: FloorType): boolean {
  let rtn = false;
  for (const sec of sectorsWithTag(world.level.sectors, line.tag)) {
    if (sec.specialdata) continue;
    rtn = true;
    const floor = new FloorMove(world, sec, type);
    world.thinkers.add(floor);
    sec.specialdata = floor;

    switch (type) {
      case 'lowerFloor':
        floor.direction = -1;
        floor.speed = FLOORSPEED;
        floor.floordestheight = findHighestFloorSurrounding(sec);
        break;

      case 'lowerFloorToLowest':
        floor.direction = -1;
        floor.speed = FLOORSPEED;
        floor.floordestheight = findLowestFloorSurrounding(sec);
        break;

      case 'turboLower':
        floor.direction = -1;
        floor.speed = FLOORSPEED * 4;
        floor.floordestheight = findHighestFloorSurrounding(sec);
        if (floor.floordestheight !== sec.floorheight) floor.floordestheight += 8 * FRACUNIT;
        break;

      case 'raiseFloorCrush':
      case 'raiseFloor':
        if (type === 'raiseFloorCrush') floor.crush = true;
        floor.direction = 1;
        floor.speed = FLOORSPEED;
        floor.floordestheight = Math.min(findLowestCeilingSurrounding(sec), sec.ceilingheight);
        // Leave 8 units of room: the crushing floor never quite meets the ceiling.
        if (type === 'raiseFloorCrush') floor.floordestheight = (floor.floordestheight - 8 * FRACUNIT) | 0;
        break;

      case 'raiseFloorTurbo':
        floor.direction = 1;
        floor.speed = FLOORSPEED * 4;
        floor.floordestheight = findNextHighestFloor(sec, sec.floorheight);
        break;

      case 'raiseFloorToNearest':
        floor.direction = 1;
        floor.speed = FLOORSPEED;
        floor.floordestheight = findNextHighestFloor(sec, sec.floorheight);
        break;

      case 'raiseFloor24':
        floor.direction = 1;
        floor.speed = FLOORSPEED;
        floor.floordestheight = (sec.floorheight + 24 * FRACUNIT) | 0;
        break;

      case 'raiseFloor512':
        floor.direction = 1;
        floor.speed = FLOORSPEED;
        floor.floordestheight = (sec.floorheight + 512 * FRACUNIT) | 0;
        break;

      case 'raiseFloor24AndChange':
        floor.direction = 1;
        floor.speed = FLOORSPEED;
        floor.floordestheight = (sec.floorheight + 24 * FRACUNIT) | 0;
        // The look of the switch's own room, straight away.
        sec.floorpic = line.frontsector.floorpic;
        sec.special = line.frontsector.special;
        break;

      case 'lowerAndChange':
        floor.direction = -1;
        floor.speed = FLOORSPEED;
        floor.floordestheight = findLowestFloorSurrounding(sec);
        floor.texture = sec.floorpic;
        // The first neighbour (in line order) whose floor is the destination.
        for (const check of sec.lines) {
          if (!(check.flags & ML_TWOSIDED)) continue;
          const other = getNextSector(check, sec);
          if (other && other.floorheight === floor.floordestheight) {
            floor.texture = other.floorpic;
            floor.newspecial = other.special;
            break;
          }
        }
        break;

      case 'raiseToTexture': {
        // VANILLA QUIRK: a side with no lower texture ("-") is texture 0,
        // so it counts with texture 0's height (64 in the IWADs). And with
        // no two-sided lines at all, MAXINT is added and wraps: the floor
        // heads for somewhere far below instead.
        let minsize = MAXINT;
        floor.direction = 1;
        floor.speed = FLOORSPEED;
        for (const check of sec.lines) {
          if (!(check.flags & ML_TWOSIDED)) continue;
          for (const sidenum of check.sidenum) {
            const h = world.textureheight(world.level.sides[sidenum]!.bottomtexture);
            if (h < minsize) minsize = h;
          }
        }
        floor.floordestheight = (sec.floorheight + minsize) | 0;
        break;
      }
    }
  }
  return rtn;
}

/** The two kinds of stairs (`stair_e`). */
export type StairType =
  /** Steps of 8, a quarter unit a tic: slow. */
  | 'build8'
  /** Steps of 16, 4 units a tic. */
  | 'turbo16';

/**
 * Builds a staircase from every sector tagged like `line` that isn't
 * already moving: that sector's floor rises one step, and the run walks on
 * to the sector behind it, as long as the floor flat is the same, each one
 * step higher than the last. Returns true if it started at least one. Our
 * `EV_BuildStairs` (p_floor.c).
 *
 * The next step is the back sector of a two-sided line whose *front* is
 * the current step, the first such line (in the sector's line order) with
 * the same flat that isn't already moving. So stairs climb in the
 * direction the mapper pointed the lines; a run never turns back.
 *
 * VANILLA QUIRK: the tag search carries on from the run's *last* step
 * (vanilla reuses `secnum`), so tagged sectors numbered between the first
 * and the last step are skipped, as if they weren't tagged.
 *
 * VANILLA QUIRK: a matching step that's already moving still adds its
 * height before it's skipped. The run can't go through it, but if the
 * current step has another matching line, the sector behind that one
 * starts a step higher than it should.
 *
 * VANILLA QUIRK: `crush` is never set on the stairs' movers, leaving
 * whatever was in the memory. We use false (as source ports do), so a
 * step blocked by a thing waits.
 */
export function evBuildStairs(world: DoorWorld, line: Pick<Line, 'tag'>, type: StairType): boolean {
  const { sectors } = world.level;
  const speed = type === 'build8' ? FLOORSPEED / 4 : FLOORSPEED * 4;
  const stairsize = (type === 'build8' ? 8 : 16) * FRACUNIT;
  const startStep = (sec: Sector, height: number): void => {
    const floor = new FloorMove(world, sec, 'stairs');
    world.thinkers.add(floor);
    sec.specialdata = floor;
    floor.direction = 1;
    floor.speed = speed;
    floor.floordestheight = height;
  };

  let rtn = false;
  let secnum = -1;
  while ((secnum = findSectorFromLineTag(sectors, line.tag, secnum)) >= 0) {
    let sec = sectors[secnum]!;
    if (sec.specialdata) continue;
    rtn = true;
    let height = (sec.floorheight + stairsize) | 0;
    startStep(sec, height);
    const texture = sec.floorpic;

    // Find the next sector to raise.
    let ok: boolean;
    do {
      ok = false;
      for (const check of sec.lines) {
        if (!(check.flags & ML_TWOSIDED)) continue;
        if (check.frontsector !== sec) continue;
        const tsec = check.backsector;
        if (!tsec || tsec.floorpic !== texture) continue;
        height = (height + stairsize) | 0;
        if (tsec.specialdata) continue;
        sec = tsec;
        secnum = sectors.indexOf(tsec);
        startStep(sec, height);
        ok = true;
        break;
      }
    } while (ok);
  }
  return rtn;
}

/**
 * Donuts: every sector tagged like `line` that isn't already moving is the
 * hole (often a pillar). The ring around it rises and the hole sinks, both
 * to the floor of the room around the ring; once there, the ring takes
 * that room's flat, and its special is cleared. It's the classic "drain the
 * slime moat" trick. Returns true if any tagged sector was free. Our
 * `EV_DoDonut` (p_floor.c), switch line 9.
 *
 * Which sectors are which goes by line order. The ring is the sector
 * behind the hole's first line; the outer room is behind the ring's first
 * line that doesn't have the hole as its back sector.
 *
 * VANILLA QUIRK: vanilla's "is it two-sided?" test is
 * `(!s2->lines[i]->flags & ML_TWOSIDED)`, which C reads as
 * `(!flags) & 4`: always 0, so it never skips anything. A one-sided line
 * there (or as the hole's first line) has no sector behind it, and vanilla
 * reads whatever is at a null pointer. We stop there instead: no donut
 * for that hole.
 *
 * VANILLA QUIRK: only the hole is checked for being busy. A ring that's
 * already moving gets a second mover, which takes over its `specialdata`.
 */
export function evDoDonut(world: DoorWorld, line: Pick<Line, 'tag'>): boolean {
  let rtn = false;
  for (const s1 of sectorsWithTag(world.level.sectors, line.tag)) {
    // ALREADY MOVING? IF SO, KEEP GOING... (vanilla's comment)
    if (s1.specialdata) continue;
    rtn = true;
    const first = s1.lines[0];
    const s2 = first ? getNextSector(first, s1) : null;
    if (!s2) continue;

    for (const check of s2.lines) {
      if (check.backsector === s1) continue;
      const s3 = check.backsector;
      if (!s3) break;

      // Spawn rising slime.
      const ring = new FloorMove(world, s2, 'donutRaise');
      world.thinkers.add(ring);
      s2.specialdata = ring;
      ring.direction = 1;
      ring.speed = FLOORSPEED / 2;
      ring.texture = s3.floorpic;
      ring.newspecial = 0;
      ring.floordestheight = s3.floorheight;

      // Spawn lowering donut-hole.
      const hole = new FloorMove(world, s1, 'lowerFloor');
      world.thinkers.add(hole);
      s1.specialdata = hole;
      hole.direction = -1;
      hole.speed = FLOORSPEED / 2;
      hole.floordestheight = s3.floorheight;
      break;
    }
  }
  return rtn;
}
