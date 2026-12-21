// A map object: anything that stands in the level and can be drawn, moved,
// shot or picked up. Our `mobj_t` (p_mobj.h): the parts built so far. Its
// state machine (state, tics), health, target and the rest arrive with
// the lessons that use them (36 on).
import type { Level } from '../map/Level';
import type { MapThing, Subsector } from '../map/types';
import type { MobjInfo } from './mapThingInfo';
import { mobjThinker } from './mobjMove';
import type { Player } from './player';
import { Thinker } from './thinkers';

export class Mobj extends Thinker {
  // Where it is. Map values are 16.16 fixed; `angle` is BAM.
  x = 0;
  y = 0;
  /** Feet. */
  z = 0;
  /** Facing: 0 east, ANG90 north. */
  angle = 0;

  // How it looks: what the renderer draws (`SpriteThing`).
  /** Index into `sprnames`. */
  sprite: number;
  /** Frame number, maybe with FF_FULLBRIGHT. */
  frame: number;

  // Its body.
  /** Half the width of its square box. */
  radius: number;
  height: number;
  /** `MF_*` bits. */
  flags: number;

  /** Momentum, per tic. */
  momx = 0;
  momy = 0;
  momz = 0;
  /** The highest floor and lowest ceiling under its box. */
  floorz = 0;
  ceilingz = 0;

  /**
   * The BSP leaf its centre is in, and so its sector (`subsector.sector`).
   * Set by `setThingPosition`, which every spawn calls.
   */
  subsector!: Subsector;
  /** Its sector's thing list, linked through the mobjs themselves: the next and previous in it. */
  snext: Mobj | null = null;
  sprev: Mobj | null = null;
  /** Its blockmap block's thing list, the same way. */
  bnext: Mobj | null = null;
  bprev: Mobj | null = null;

  /**
   * Which player a monster checks first when it looks for one (Lesson 45).
   * Rolled at spawn, so spawning uses the RNG.
   */
  lastlook = 0;
  /** The THINGS record it was spawned from, if any: kept for respawning. */
  spawnpoint: MapThing | null = null;

  /**
   * The player whose body this is, or null for every other thing. Shared
   * code asks this to tell the two apart: only a player slides along walls,
   * holds move keys, has eyes to bob.
   */
  player: Player | null = null;

  /**
   * The level it's in, set by `spawnMobj`: what its `think()` moves it
   * through. (Vanilla's play code reads the level from globals.)
   */
  level!: Level;

  constructor(readonly info: MobjInfo) {
    super();
    this.sprite = info.sprite;
    this.frame = info.frame;
    this.radius = info.radius;
    this.height = info.height;
    this.flags = info.flags;
  }

  /** One tic: `P_MobjThinker`, which moves it by its momentum. Animating comes in Lesson 36. */
  override think(): void {
    mobjThinker(this);
  }
}
