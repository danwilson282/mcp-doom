// Lights that change by themselves: one small thinker per sector, rewriting
// its `lightlevel`. The renderer reads the light every frame, so that's all
// it takes. Our p_lights.c.
import type { Line, Sector } from '../../map/types';
import { Thinker } from '../thinkers';
import type { DoorWorld } from './doors';
import { findMinSurroundingLight, getNextSector, sectorsWithTag } from './sectorUtils';

/** How far a glowing light moves a tic (p_spec.h). */
export const GLOWSPEED = 8;
/** How long a strobe stays bright (p_spec.h), in tics. */
export const STROBEBRIGHT = 5;
/** How long a fast strobe stays dark (p_spec.h), in tics. */
export const FASTDARK = 15;
/** How long a slow strobe stays dark (p_spec.h), in tics: a second. */
export const SLOWDARK = 35;

/** What a light needs from the world: a sector's neighbours, the thinker list and P_Random. */
export type LightWorld = Pick<DoorWorld, 'level' | 'thinkers' | 'rng'>;

/**
 * A regular flash, bright for `brighttime` and dark for `darktime`: our
 * `strobe_t` and `T_StrobeFlash` (p_lights.c). Sector specials 2, 3, 4, 12
 * and 13, and line 17.
 */
export class Strobe extends Thinker {
  /** Tics until the next change. */
  count = 0;
  /** The dark level: the darkest neighbour's light, or 0. */
  minlight = 0;
  /** The bright level: the sector's own light when the strobe started. */
  maxlight = 0;
  /** Tics dark: FASTDARK or SLOWDARK. */
  darktime = 0;
  /** Tics bright: STROBEBRIGHT. */
  brighttime = STROBEBRIGHT;

  constructor(readonly sector: Sector) {
    super();
  }

  /** One tic: `T_StrobeFlash`. When the count runs out, swap bright for dark or back. */
  override think(): void {
    if (--this.count) return;
    if (this.sector.lightlevel === this.minlight) {
      this.sector.lightlevel = this.maxlight;
      this.count = this.brighttime;
    } else {
      this.sector.lightlevel = this.minlight;
      this.count = this.darktime;
    }
  }
}

/**
 * Starts `sector` strobing, dark for `fastOrSlow` tics at a time. Our
 * `P_SpawnStrobeFlash` (p_lights.c). `inSync` strobes go dark on the first
 * tic, so every one on the map flashes together; the others wait 1–8 tics
 * by P_Random first.
 *
 * Clears the sector's special ("nothing special about it during
 * gameplay"): the light is the thinker's job now.
 *
 * VANILLA QUIRK: if no neighbour is darker, the strobe goes down to 0
 * (black) rather than not at all.
 */
export function spawnStrobeFlash(world: LightWorld, sector: Sector, fastOrSlow: number, inSync: boolean): Strobe {
  const flash = new Strobe(sector);
  world.thinkers.add(flash);
  flash.darktime = fastOrSlow;
  flash.brighttime = STROBEBRIGHT;
  flash.maxlight = sector.lightlevel;
  flash.minlight = findMinSurroundingLight(sector, sector.lightlevel);
  if (flash.minlight === flash.maxlight) flash.minlight = 0;
  sector.special = 0;
  flash.count = inSync ? 1 : (world.rng.pRandom() & 7) + 1;
  return flash;
}

/**
 * A broken light: blinks off and on at random. Our `lightflash_t` and
 * `T_LightFlash` (p_lights.c). Sector special 1.
 */
export class LightFlash extends Thinker {
  /** Tics until the next change. */
  count = 0;
  /** The dark level: the darkest neighbour's light. */
  minlight = 0;
  /** The bright level: the sector's own light when the blinking started. */
  maxlight = 0;
  /** Mask for a bright spell: `(P_Random() & maxtime) + 1` tics. */
  maxtime = 64;
  /** Mask for a dark spell: `(P_Random() & mintime) + 1` tics. */
  mintime = 7;

  constructor(
    private readonly world: LightWorld,
    readonly sector: Sector,
  ) {
    super();
  }

  /** One tic: `T_LightFlash`. When the count runs out, swap and roll the next spell's length. */
  override think(): void {
    if (--this.count) return;
    if (this.sector.lightlevel === this.maxlight) {
      this.sector.lightlevel = this.minlight;
      this.count = (this.world.rng.pRandom() & this.mintime) + 1;
    } else {
      this.sector.lightlevel = this.maxlight;
      this.count = (this.world.rng.pRandom() & this.maxtime) + 1;
    }
  }
}

/**
 * Starts `sector` blinking, between its light and its darkest neighbour's.
 * Our `P_SpawnLightFlash` (p_lights.c). Clears the sector's special.
 *
 * VANILLA QUIRK: the bright mask, `maxtime`, is 64: one bit, where the dark
 * one (7) is three. `P_Random() & 64` is 0 or 64, so a bright spell is
 * 1 tic or 65 tics long and never anything in between: the light mostly
 * stays on, with the odd single-tic flash between two dark spells.
 */
export function spawnLightFlash(world: LightWorld, sector: Sector): LightFlash {
  sector.special = 0;
  const flash = new LightFlash(world, sector);
  world.thinkers.add(flash);
  flash.maxlight = sector.lightlevel;
  flash.minlight = findMinSurroundingLight(sector, sector.lightlevel);
  flash.maxtime = 64;
  flash.mintime = 7;
  flash.count = (world.rng.pRandom() & flash.maxtime) + 1;
  return flash;
}

/**
 * A light that fades down and up, GLOWSPEED a tic: our `glow_t` and
 * `T_Glow` (p_lights.c). Sector special 8.
 */
export class Glow extends Thinker {
  /** The bottom of the glow: the darkest neighbour's light. */
  minlight = 0;
  /** The top: the sector's own light when the glow started. */
  maxlight = 0;
  /** −1 fading down, 1 brightening. */
  direction: -1 | 1 = -1;

  constructor(readonly sector: Sector) {
    super();
  }

  /**
   * One tic: `T_Glow`. A step that reaches or passes an end is taken back,
   * and the glow turns round.
   *
   * VANILLA QUIRK: so the light never shows either end (the 200 it started
   * at, or the min), and it shows the level just inside each end twice.
   */
  override think(): void {
    const sec = this.sector;
    if (this.direction === -1) {
      sec.lightlevel -= GLOWSPEED;
      if (sec.lightlevel <= this.minlight) {
        sec.lightlevel += GLOWSPEED;
        this.direction = 1;
      }
    } else {
      sec.lightlevel += GLOWSPEED;
      if (sec.lightlevel >= this.maxlight) {
        sec.lightlevel -= GLOWSPEED;
        this.direction = -1;
      }
    }
  }
}

/** Starts `sector` glowing, down to its darkest neighbour's light first. Our `P_SpawnGlowingLight` (p_lights.c). Clears the special. */
export function spawnGlowingLight(world: LightWorld, sector: Sector): Glow {
  const g = new Glow(sector);
  world.thinkers.add(g);
  g.minlight = findMinSurroundingLight(sector, sector.lightlevel);
  g.maxlight = sector.lightlevel;
  g.direction = -1;
  sector.special = 0;
  return g;
}

/**
 * Firelight: every 4 tics the light drops a random 0, 16, 32 or 48 below
 * its max. Our `fireflicker_t` and `T_FireFlicker` (p_lights.c). Sector
 * special 17.
 */
export class FireFlicker extends Thinker {
  /** Tics until the next change. */
  count = 4;
  /** The floor: the darkest neighbour's light + 16. */
  minlight = 0;
  /** The sector's own light when the flicker started. */
  maxlight = 0;

  constructor(
    private readonly world: LightWorld,
    readonly sector: Sector,
  ) {
    super();
  }

  /**
   * One tic: `T_FireFlicker`.
   *
   * VANILLA QUIRK: the floor check takes the amount off the *current* light,
   * not off the max it then subtracts from. Once the light is low, almost
   * any roll pushes it under the floor, so it sits at `minlight` until a
   * roll of 0 puts it back at the max.
   */
  override think(): void {
    if (--this.count) return;
    const amount = (this.world.rng.pRandom() & 3) * 16;
    if (this.sector.lightlevel - amount < this.minlight) this.sector.lightlevel = this.minlight;
    else this.sector.lightlevel = this.maxlight - amount;
    this.count = 4;
  }
}

/** Starts `sector` flickering like a fire. Our `P_SpawnFireFlicker` (p_lights.c). Clears the special. */
export function spawnFireFlicker(world: LightWorld, sector: Sector): FireFlicker {
  // Note that we are resetting sector attributes. Nothing special about it
  // during gameplay. (vanilla's comment)
  sector.special = 0;
  const flick = new FireFlicker(world, sector);
  world.thinkers.add(flick);
  flick.maxlight = sector.lightlevel;
  flick.minlight = findMinSurroundingLight(sector, sector.lightlevel) + 16;
  flick.count = 4;
  return flick;
}

/**
 * Starts every sector tagged like `line` strobing, slow and out of step,
 * unless its floor or ceiling is moving. Our `EV_StartLightStrobing`
 * (p_lights.c): walk-over line 17.
 *
 * VANILLA QUIRK: a strobe doesn't take the sector's `specialdata`, so it
 * doesn't stop itself starting again: a second trigger adds a second strobe
 * to the sector, and the two fight over its light.
 */
export function evStartLightStrobing(world: LightWorld, line: Pick<Line, 'tag'>): void {
  for (const sec of sectorsWithTag(world.level.sectors, line.tag)) {
    if (sec.specialdata) continue;
    spawnStrobeFlash(world, sec, SLOWDARK, false);
  }
}

/**
 * Turns the lights off in every sector tagged like `line`: each goes down
 * to its darkest neighbour's light (or keeps its own, if that's darker).
 * Our `EV_TurnTagLightsOff` (p_lights.c): walk-over line 104.
 */
export function evTurnTagLightsOff(world: LightWorld, line: Pick<Line, 'tag'>): void {
  for (const sector of sectorsWithTag(world.level.sectors, line.tag)) {
    sector.lightlevel = findMinSurroundingLight(sector, sector.lightlevel);
  }
}

/**
 * Sets the light of every sector tagged like `line` to `bright`; 0 means
 * "the brightest neighbour's". Our `EV_LightTurnOn` (p_lights.c): lines
 * 12, 13, 35, 79, 80, 81, 138 and 139.
 *
 * VANILLA QUIRK: the search writes its answer into `bright` itself, so
 * only the first tagged sector searches. Every later one gets the first
 * one's brightest neighbour, whatever is next to it.
 */
export function evLightTurnOn(world: LightWorld, line: Pick<Line, 'tag'>, bright: number): void {
  for (const sector of sectorsWithTag(world.level.sectors, line.tag)) {
    // bright = 0 means to search for highest light level surrounding sector
    if (!bright) {
      for (const templine of sector.lines) {
        const temp = getNextSector(templine, sector);
        if (temp && temp.lightlevel > bright) bright = temp.lightlevel;
      }
    }
    sector.lightlevel = bright;
  }
}
