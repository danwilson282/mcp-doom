// What the player can see: the things in front of them, on the screen, with
// no wall in the way and enough light. Not a picture, but the same answer
// one would give: the renderer's own rules for where a thing lands and how
// dark it's drawn (`R_ProjectSprite`, r_things.c), and the monsters' test for
// a wall in between (`P_CheckSight`, p_sight.c).
import type { Game } from '../../core/game';
import { FRACUNIT, pointToAngle2 } from '../../core/math';
import { initLightTables, LIGHTLEVELS, LIGHTSCALESHIFT, LIGHTSEGSHIFT, MAXLIGHTSCALE } from '../../core/render/lighting';
import { FF_FULLBRIGHT } from '../../core/render/sprites';
import { Mobj, type Player } from '../../core/sim';
import { MF_CORPSE, MF_COUNTKILL, MF_MISSILE, MF_NOSECTOR, MF_SPECIAL } from '../../core/sim/mobjFlags';
import { checkSight } from '../../core/sim/sight';
import { DARKEST, SMALLEST } from '../config/limits';

/** Something the player can see. */
export interface VisibleThing {
  /** What it is, by its name in `mobjinfo`: MT_TROOP. Not for the agent's eyes: format.ts turns it into looks. */
  readonly type: string;
  readonly kind: 'monster' | 'corpse' | 'item' | 'missile' | 'other';
  /** From the player, in map units. */
  readonly distance: number;
  /** How far round from straight ahead, in degrees: left is positive, as angles are. */
  readonly bearing: number;
  /** How far its feet are above the player's, in map units: negative is below. */
  readonly up: number;
  readonly x: number;
  readonly y: number;
}

/** What to look in: the parts of a `Game` it takes. */
export type Scene = Pick<Game, 'level' | 'player' | 'world'>;

const DEGREES = 360 / 2 ** 32;
const RADIANS = Math.PI / 180;
/** Half the view's width: it's 90 degrees across. */
const HALF_VIEW = 45;
/** The view is 320 by 168: from the middle to an edge, in pixels. A thing's size on screen is `HALF_WIDTH` × its size ÷ how far ahead it is. */
const HALF_WIDTH = 160;
const HALF_HEIGHT = 84;
/** Nearer than this, the renderer draws nothing (`MINZ`): you're standing on it. */
const NEAREST = 4;

const { scalelight } = initLightTables();

function kindOf({ info, flags }: Mobj): VisibleThing['kind'] {
  // The floating skulls don't count as kills, but nobody would call them scenery.
  const monster = (info.flags & MF_COUNTKILL) !== 0 || info.name === 'MT_SKULL';
  if (monster) return flags & MF_CORPSE ? 'corpse' : 'monster';
  if (flags & MF_SPECIAL) return 'item';
  return flags & MF_MISSILE ? 'missile' : 'other';
}

const bearingOf = (mo: Mobj, thing: Mobj): number => ((pointToAngle2(mo.x, mo.y, thing.x, thing.y) - mo.angle) | 0) * DEGREES;
const distanceTo = (mo: Mobj, thing: Mobj): number => Math.hypot(thing.x - mo.x, thing.y - mo.y) / FRACUNIT;

/** How far ahead `thing` is, or null if it isn't on the screen. */
function onScreen({ mo, viewz }: Player, thing: Mobj): number | null {
  const bearing = bearingOf(mo, thing);
  if (Math.abs(bearing) > HALF_VIEW) return null;
  const ahead = distanceTo(mo, thing) * Math.cos(bearing * RADIANS);
  if (ahead < NEAREST) return null;
  /** The screen's edge, up or down, that far away. */
  const edge = (HALF_HEIGHT * ahead) / HALF_WIDTH;
  const feet = (thing.z - viewz) / FRACUNIT;
  const height = thing.height / FRACUNIT;
  if (feet > edge || feet + height < -edge) return null;
  return (HALF_WIDTH * height) / ahead < SMALLEST ? null : ahead;
}

/** Whether it's drawn bright enough to make out: the colormap `R_ProjectSprite` would pick, against the darkest we count. */
function lit({ extralight, fixedcolormap }: Player, thing: Mobj, ahead: number): boolean {
  if (fixedcolormap || thing.frame & FF_FULLBRIGHT) return true;
  const band = Math.min((thing.subsector.sector.lightlevel >> LIGHTSEGSHIFT) + extralight, LIGHTLEVELS - 1);
  const scale = Math.min(((HALF_WIDTH / ahead) * FRACUNIT) >> LIGHTSCALESHIFT, MAXLIGHTSCALE - 1);
  return scalelight[band]![scale]! <= DARKEST;
}

/** The things the player can see: the game's own objects, so you can tell whether you've seen one before. */
export function inView({ level, player, world }: Scene, wanted: (thing: Mobj) => boolean = () => true): Mobj[] {
  if (!level || !player || !world) return [];
  const { mo } = player;
  const seen: Mobj[] = [];
  for (const thing of world.thinkers) {
    if (!(thing instanceof Mobj) || thing === mo || thing.removed || thing.flags & MF_NOSECTOR || !wanted(thing)) continue;
    const ahead = onScreen(player, thing);
    if (ahead !== null && lit(player, thing, ahead) && checkSight(level, mo, thing)) seen.push(thing);
  }
  return seen;
}

/** The live monsters the player can see. */
export const monstersInView = (scene: Scene): Mobj[] => inView(scene, (thing) => kindOf(thing) === 'monster');

/** Everything the player can see, described, nearest first; but not their own shots. */
export function thingsInView(scene: Scene): VisibleThing[] {
  const mo = scene.player?.mo;
  if (!mo) return [];
  return inView(scene, ({ flags, target }) => !(flags & MF_MISSILE && target === mo))
    .map((thing) => ({
      type: thing.info.name,
      kind: kindOf(thing),
      distance: distanceTo(mo, thing),
      bearing: bearingOf(mo, thing),
      up: (thing.z - mo.z) / FRACUNIT,
      x: thing.x / FRACUNIT,
      y: thing.y / FRACUNIT,
    }))
    .sort((a, b) => a.distance - b.distance);
}
