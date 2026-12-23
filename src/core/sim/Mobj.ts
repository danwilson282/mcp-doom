// A map object: anything that stands in the level and can be drawn, moved,
// shot or picked up. Our `mobj_t` (p_mobj.h): the parts built so far. The
// rest arrive with the lessons that use them.
import type { Level } from '../map/Level';
import type { MapThing, Subsector } from '../map/types';
import { type MobjInfo, states } from './info';
import { mobjThinker } from './mobjMove';
import type { Player } from './player';
import type { World } from './spawn';
import { Thinker } from './thinkers';

/**
 * The parts of the world a thing's own code reaches for while it moves and
 * acts: the level, the dice, and the thinker list for what it spawns.
 * (A boss's death also moves floors and ends the level: `textureheight`,
 * `exit`.) Vanilla's play code reads them all from globals.
 */
export type MobjWorld = Pick<World, 'level' | 'rng' | 'thinkers' | 'players' | 'playeringame' | 'skill' | 'netgame' | 'gametic' | 'leveltime' | 'textureheight' | 'exit' | 'sounds'>;

export class Mobj extends Thinker {
  // Where it is. Map values are 16.16 fixed; `angle` is BAM.
  x = 0;
  y = 0;
  /** Feet. */
  z = 0;
  /** Facing: 0 east, ANG90 north. */
  angle = 0;

  /** Its type's number (`mobjtype_t`): `info` is `mobjinfo[type]`. */
  readonly type: number;

  // Where it is in its animation. Vanilla keeps a `state_t *`; we keep the
  // state's number, an index into `states`.
  /** The state it's in. */
  state: number;
  /** Tics left in this state; -1 for a state that lasts forever. */
  tics: number;

  // How it looks: the current state's picture, copied here for the renderer
  // (`SpriteThing`).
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
  /** Hit points: starts at the type's `spawnhealth`; 0 or less is dead. */
  health: number;
  /**
   * Tics before it may act: a player can't move or turn while it's above 0
   * (a teleport sets 18); a chasing monster counts it down (`A_Chase`) and
   * waits until it's 0 before its first attack (Lesson 46). Starts at the
   * type's `reactiontime`, or at 0 on nightmare (`spawnMobj`).
   */
  reactiontime: number;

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
   * Who this thing is after or came from: for a missile, whoever fired it
   * (so it can't hit them, and they get the blame for what it hurts). A
   * monster, who it's after: the player it saw or heard (`A_Look`), or
   * whoever last hurt it (`damageMobj`), player or not.
   */
  target: Mobj | null = null;
  /**
   * How much longer a monster sticks with its `target` whoever else hurts it
   * (`threshold`): set to BASETHRESHOLD when someone hurts it (`damageMobj`),
   * counted down by `A_Chase`. 0: the next to hurt it becomes its target.
   */
  threshold = 0;
  /** What a homing missile chases (`tracer`): the revenant rocket's quarry (`A_Tracer`). */
  tracer: Mobj | null = null;

  /**
   * Which way a monster is walking (`movedir`): one of the eight compass
   * directions DI_EAST (0) … DI_SOUTHEAST (7), or DI_NODIR (8). Starts at 0,
   * east, as vanilla's zeroed `mobj_t` does.
   */
  movedir = 0;
  /** Steps left before a chasing monster picks a new direction (`movecount`). */
  movecount = 0;

  /**
   * Which player a monster checks first when it looks for one (`lookForPlayers`).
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

  /**
   * The world it's in, set by `spawnMobj` (so `world.level` is `level`):
   * what a missile needs to roll damage and explode. Mobjs made by hand in
   * tests, with no world, can't be missiles.
   */
  world!: MobjWorld;

  /**
   * A mobj of type `info`, in its spawn state: the part of `P_SpawnMobj`
   * (p_mobj.c) that fills the struct in. `spawnMobj` puts it in the world.
   */
  constructor(readonly info: MobjInfo) {
    super();
    this.type = info.type;
    const st = states[info.spawnstate]!;
    this.state = info.spawnstate;
    this.tics = st.tics;
    this.sprite = st.sprite;
    this.frame = st.frame;
    this.radius = info.radius;
    this.height = info.height;
    this.flags = info.flags;
    this.health = info.spawnhealth;
    this.reactiontime = info.reactiontime;
  }

  /** One tic: `P_MobjThinker`, which moves it by its momentum and steps it through its states. */
  override think(): void {
    mobjThinker(this);
  }
}
