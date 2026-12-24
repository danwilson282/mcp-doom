// What the player can see of the room: a fan of rays across the view, each
// followed along the floor until something stops it. Like a picture 31
// pixels wide that holds distances instead of colours.
//
// A ray crosses the map's lines in order (`P_PathTraverse`, p_maputl.c). At
// each, the gap between the two sides (`P_LineOpening`) says whether a
// player could walk on (the rules of `P_TryMove`, p_map.c), and how much of
// what's beyond they can see (as `P_CrossSubsector`, p_sight.c, narrows a
// monster's sight).
import { type Line, ML_BLOCKING, type Sector } from '../../core/map/types';
import { angleAdd, FRACUNIT, toFineIndex } from '../../core/math';
import { finecosine, finesine } from '../../core/math/tables';
import { initLightTables, LIGHTLEVELS, LIGHTSCALESHIFT, LIGHTSEGSHIFT, MAXLIGHTSCALE } from '../../core/render/lighting';
import type { Mobj, Player } from '../../core/sim';
import { lineOpening, pointOnLineSide } from '../../core/sim/map';
import { pathTraverse, PT_ADDLINES } from '../../core/sim/pathTraverse';
import { DARKEST, RAY_GAP, RAY_RANGE, RAYS } from '../config/limits';
import { floorLook, wallLook } from '../config/surfaces';
import type { Scene } from './things';

/** Where the floor changes, and the player could walk on. Distances and heights in map units. */
export interface Passed {
  readonly at: number;
  /** How far up, or down if negative. Null: down, but you can't see how far. */
  readonly up: number | null;
  /** Too far down to climb back. */
  readonly drop: boolean;
  /** What the floor looks like from here on, if that changed: null for a plain one. */
  readonly floor?: string | null;
}

/** What stops a ray: something to look at, a floor too high, a gap too low, or the end of what can be seen. */
export interface End {
  readonly kind: 'wall' | 'door' | 'switch' | 'bars' | 'ledge' | 'low' | 'dark' | 'hidden' | 'far';
  readonly at: number;
  /** Of a ledge, from the floor before it (null: that floor is out of sight), or of a low gap. */
  readonly height: number | null;
  /** The number of the line it stopped at, to tell one long wall from two; -1 for none. */
  readonly line: number;
}

export interface Ray {
  /** Degrees from straight ahead: left is positive. */
  readonly bearing: number;
  readonly passed: readonly Passed[];
  readonly end: End;
}

export interface Room {
  /** What the player stands on, if it isn't plain. */
  readonly floor: string | null;
  /** How high the ceiling above them is, from the floor. Null: open sky. */
  readonly ceiling: number | null;
  /** Left to right. */
  readonly rays: readonly Ray[];
}

/** Whose eyes: the parts of a `Player` it takes. */
export type Eyes = Pick<Player, 'viewz' | 'extralight' | 'fixedcolormap'> & {
  readonly mo: Pick<Mobj, 'x' | 'y' | 'angle'> & { readonly subsector: { readonly sector: Sector } };
};

/** As `P_TryMove` has it: the highest step up, and the lowest gap, for a player. */
const STEP = 24;
const TALL = 56;
/** The view's top and bottom edges, as slopes: 84 pixels up or down for every 160 ahead. */
const EDGE = 84 / 160;
const RADIANS = Math.PI / 180;
const SKY = 'F_SKY1';

const { scalelight } = initLightTables();

/**
 * How far ahead a sector can be made out, by its light: 0 is not at all. The
 * colormap `R_RenderSegLoop` (r_segs.c) would draw it with, against the
 * darkest we count. Every wall gets the same light, whichever way it faces.
 */
function reach({ lightlevel }: Sector, { extralight, fixedcolormap }: Eyes): number {
  if (fixedcolormap) return Infinity;
  const band = Math.min((lightlevel >> LIGHTSEGSHIFT) + extralight, LIGHTLEVELS - 1);
  const scale = scalelight[band]!.findIndex((colormap) => colormap <= DARKEST);
  if (scale === 0) return Infinity;
  return scale < 0 || scale >= MAXLIGHTSCALE ? 0 : ((160 * FRACUNIT) >> LIGHTSCALESHIFT) / scale;
}

/** How far to turn a ray that slipped through a corner, in degrees: too little to notice. */
const NUDGE = 0.1;

/** Follows a ray, `bearing` degrees left of straight ahead, from the player's eye. `again`: it's the second try, after a slip through a corner. */
export function castRay(level: NonNullable<Scene['level']>, eyes: Eyes, bearing: number, again = false): Ray {
  const { mo } = eyes;
  const eye = eyes.viewz / FRACUNIT;
  const fine = toFineIndex(angleAdd(mo.angle, (bearing / 360) * 2 ** 32));
  const x2 = (mo.x + RAY_RANGE * finecosine[fine]!) | 0;
  const y2 = (mo.y + RAY_RANGE * finesine[fine]!) | 0;
  /** Slopes on the screen go by how far ahead a thing is, not how far away. */
  const cos = Math.cos(bearing * RADIANS);

  const passed: Passed[] = [];
  let end: End | null = null;
  let slipped = false;
  /** The sector the ray is in, and where it came in. */
  let near = mo.subsector.sector;
  let from = 0;
  /** The slopes between which the player can see past everything so far. */
  let top = EDGE;
  let bottom = -EDGE;
  /** The floor as last told. */
  let toldFloor = near.floorheight / FRACUNIT;
  let toldLook = floorLook(near.floorpic);
  /** Where it dropped away with the floor below not seen yet, and whether that was by more than a step. */
  let edge: { at: number; drop: boolean } | null = null;
  /** Where it got too dark to see, if it's still dark. */
  let darkFrom: number | null = null;

  const slope = (z: number, at: number): number => (z - eye) / Math.max(at * cos, 1);
  const inWindow = (s: number): boolean => s > bottom && s < top;

  /** The ray leaves `near` at `to`: tell its floor, if any of it is seen. */
  const leave = (to: number): void => {
    const seenTo = reach(near, eyes) / cos;
    if (seenTo >= to) darkFrom = null;
    else darkFrom ??= Math.max(from, seenTo);

    const floor = near.floorheight / FRACUNIT;
    const look = floorLook(near.floorpic);
    if (floor === toldFloor && look === toldLook) return void (edge = null);
    // The nearest of it that's in view is the best lit.
    const first = Math.max(from, bottom < 0 ? (floor - eye) / bottom / cos : 0);
    if (floor >= eye || !inWindow(slope(floor, to)) || first > seenTo) return;
    const changed = look === toldLook ? {} : { floor: look };
    const last = passed.at(-1);
    // A riser is seen before the floor on top of it: one change, not two.
    if (floor === toldFloor && last?.at === from) passed[passed.length - 1] = { ...last, ...changed };
    else passed.push({ at: edge?.at ?? from, up: floor - toldFloor, drop: edge?.drop ?? false, ...changed });
    toldFloor = floor;
    toldLook = look;
    edge = null;
  };

  const stop = (kind: End['kind'], at: number, line: Line | null = null, height: number | null = null): false => {
    if (edge) passed.push({ at: edge.at, up: null, drop: edge.drop });
    end = darkFrom === null || kind === 'far' ? { kind, at, height, line: line ? level.lines.indexOf(line) : -1 } : { kind: 'dark', at: darkFrom, height: null, line: -1 };
    return false;
  };

  pathTraverse(level, mo.x, mo.y, x2, y2, PT_ADDLINES, (hit) => {
    if (!('line' in hit)) return true;
    const { line } = hit;
    const at = (hit.frac / FRACUNIT) * RAY_RANGE;
    leave(at);

    const behind = pointOnLineSide(mo.x, mo.y, line);
    const face = level.sides[line.sidenum[behind]];
    if (!face) {
      // The back of an outside wall. VANILLA QUIRK: a trace exactly through
      // the corner where two walls meet can miss both (`P_PathTraverse`).
      slipped = true;
      return stop('wall', at, line);
    }
    const opening = lineOpening(line);
    if (!opening) return stop(wallLook(face.midtexture), at, line);
    const far = behind ? line.frontsector : line.backsector!;
    const floor = far.floorheight / FRACUNIT;
    const rise = floor - near.floorheight / FRACUNIT;
    const gap = opening.openrange / FRACUNIT;
    const riser = slope(floor, at);

    if (gap <= 0) return stop(wallLook(rise > 0 && floor > eye ? face.bottomtexture : face.toptexture), at, line);
    if (line.flags & ML_BLOCKING && face.midtexture !== '-') return stop('bars', at, line);
    if (rise > STEP && riser > bottom) {
      const look = wallLook(face.bottomtexture);
      if (look !== 'wall' || riser >= top) return stop(look, at, line);
      return stop('ledge', at, line, edge ? null : rise);
    }
    if (gap < TALL) return stop('low', at, line, gap);

    if (rise > 0 && !edge && darkFrom === null && inWindow(riser)) {
      passed.push({ at, up: floor - toldFloor, drop: false });
      toldFloor = floor;
    }
    if (rise < 0 && (edge || (darkFrom === null && inWindow(slope(near.floorheight / FRACUNIT, at))))) {
      edge = { at: edge?.at ?? at, drop: (edge?.drop ?? false) || rise < -STEP };
    }

    top = Math.min(top, slope(opening.opentop / FRACUNIT, at));
    bottom = Math.max(bottom, slope(opening.openbottom / FRACUNIT, at));
    if (top <= bottom) return stop('hidden', at);
    near = far;
    from = at;
    return true;
  });
  if (!end) {
    leave(RAY_RANGE);
    stop('far', RAY_RANGE);
  }
  if (slipped && !again) return { ...castRay(level, eyes, bearing - NUDGE, true), bearing };
  return { bearing, passed, end: end! };
}

/** What the player can see of the room they're in, and beyond. Looking changes nothing. */
export function roomInView({ level, player }: Scene): Room | null {
  if (!level || !player) return null;
  const { floorheight, ceilingheight, floorpic, ceilingpic } = player.mo.subsector.sector;
  return {
    floor: floorLook(floorpic),
    ceiling: ceilingpic === SKY ? null : (ceilingheight - floorheight) / FRACUNIT,
    rays: Array.from({ length: RAYS }, (_, i) => castRay(level, player, ((RAYS - 1) / 2 - i) * RAY_GAP)),
  };
}
