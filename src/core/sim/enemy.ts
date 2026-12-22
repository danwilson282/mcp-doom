// Monster brains: hearing, looking and chasing. Our slice of p_enemy.c
// (P_NoiseAlert, P_RecursiveSound, P_LookForPlayers, A_Look, P_Move,
// P_TryWalk, P_NewChaseDir, A_Chase, A_FaceTarget). Attacks, pain and
// death are Lesson 46's.
import { sk_nightmare } from '../game/skill';
import type { Level } from '../map/Level';
import { ML_SOUNDBLOCK, ML_TWOSIDED, type Sector } from '../map/types';
import { ANG270, ANG90 } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { states } from './info';
import { pointToAngle2 } from '../math/pointToAngle';
import { MELEERANGE } from './attack';
import { approxDistance, attemptMove, lineOpening } from './map';
import { FLOATSPEED } from './mobjMove';
import { Mobj, type MobjWorld } from './Mobj';
import { MF_AMBUSH, MF_COUNTKILL, MF_FLOAT, MF_INFLOAT, MF_JUSTATTACKED, MF_SHADOW, MF_SHOOTABLE } from './mobjFlags';
import { setMobjState } from './mobjState';
import { checkSight } from './sight';
import type { Thinker } from './thinkers';

/**
 * `target` made a noise where `emitter` stands (a player firing: both are
 * the player). Our `P_NoiseAlert` (p_enemy.c): a new `validcount`, then
 * the flood from the emitter's sector. Every sector it reaches remembers
 * `target` as its `soundtarget`, for its monsters' `A_Look`.
 */
export function noiseAlert(level: Pick<Level, 'validcount'>, target: Mobj, emitter: Mobj): void {
  level.validcount++;
  recursiveSound(level, emitter.subsector.sector, 0, target);
}

/**
 * Floods `sec` and the sectors beyond it with the noise. Our
 * `P_RecursiveSound` (p_enemy.c). `soundblocks` is how many sound-blocking
 * lines (ML_SOUNDBLOCK) it has passed: 0 or 1.
 *
 * A sector is skipped if this noise already reached it with no more
 * blocks than now. Otherwise it's marked, and the noise goes on through
 * each of its two-sided lines that isn't shut (`openrange` above 0): past
 * a sound-blocking line only if it hasn't passed one yet. So one such line
 * muffles nothing, and it takes two to stop a noise.
 */
function recursiveSound(level: Pick<Level, 'validcount'>, sec: Sector, soundblocks: number, soundtarget: Mobj): void {
  // Wake up all monsters in this sector.
  if (sec.validcount === level.validcount && sec.soundtraversed <= soundblocks + 1) return; // already flooded
  sec.validcount = level.validcount;
  sec.soundtraversed = soundblocks + 1;
  sec.soundtarget = soundtarget;

  for (const check of sec.lines) {
    if (!(check.flags & ML_TWOSIDED)) continue;
    const opening = lineOpening(check);
    if (!opening || opening.openrange <= 0) continue; // closed door
    const other = check.frontsector === sec ? check.backsector! : check.frontsector;
    if (check.flags & ML_SOUNDBLOCK) {
      if (!soundblocks) recursiveSound(level, other, 1, soundtarget);
    } else {
      recursiveSound(level, other, soundblocks, soundtarget);
    }
  }
}

/** What looking for players needs: the players, and the level to look through. */
export type LookWorld = Pick<MobjWorld, 'level' | 'players' | 'playeringame'>;

/**
 * Is there a living player `actor` can see? If so, they become its
 * `target`. Our `P_LookForPlayers` (p_enemy.c).
 *
 * It goes round the player slots from `actor.lastlook`, leaving `lastlook`
 * at the one it stopped on, so in a co-op game monsters spread their
 * attention. It gives up after two players in the game, or on reaching the
 * slot before the one it started from. A player counts if alive and in
 * sight (`checkSight`), and, unless `allaround`, in the 180° in front of
 * `actor`, or behind it but no more than MELEERANGE (64) away: you can't
 * sneak right up behind a monster.
 *
 * VANILLA QUIRK: the stop slot is tested before the player in it. With one
 * player, a monster whose `lastlook` is 1 walks round to slot 0, finds it's
 * the stop slot (1 − 1), and gives up without looking, so it misses its
 * first look. `spawnMobj` rolls `lastlook`, so a quarter of monsters do this.
 */
export function lookForPlayers(world: LookWorld, actor: Mobj, allaround: boolean): boolean {
  let c = 0;
  const stop = (actor.lastlook - 1) & 3;
  for (; ; actor.lastlook = (actor.lastlook + 1) & 3) {
    if (!world.playeringame[actor.lastlook]) continue;
    if (c++ === 2 || actor.lastlook === stop) return false; // done looking

    const player = world.players[actor.lastlook];
    // Not spawned yet (a map with no start for them): nothing to see. Vanilla
    // always has the player_t, and would crash on its missing body.
    if (!player) continue;
    if (player.health <= 0) continue; // dead
    if (!checkSight(world.level, actor, player.mo)) continue; // out of sight

    if (!allaround) {
      const an = (pointToAngle2(actor.x, actor.y, player.mo.x, player.mo.y) - actor.angle) >>> 0;
      if (an > ANG90 && an < ANG270) {
        const dist = approxDistance((player.mo.x - actor.x) | 0, (player.mo.y - actor.y) | 0);
        // If real close, react anyway.
        if (dist > MELEERANGE) continue; // behind back
      }
    }
    actor.target = player.mo;
    return true;
  }
}

/**
 * The see sounds that come in sets: vanilla picks one of the set at random
 * (`P_Random() % n`). The zombies' three "posit"s, the imps' two "bgsit"s.
 */
const SEESOUND_SETS: Readonly<Record<string, number>> = { posit1: 3, posit2: 3, posit3: 3, bgsit1: 2, bgsit2: 2 };

/**
 * A sleeping monster looks around: the action in every monster's spawn
 * (idle) states. Our `A_Look` (p_enemy.c).
 *
 * First its ears. If its sector has heard a noise (`soundtarget`, left by
 * `noiseAlert`) from someone still shootable, that's its target. A normal
 * monster wakes at once; an ambush (deaf) one only if it can also see them,
 * though it needn't be facing them. Otherwise its eyes: `lookForPlayers`,
 * in front only. Nothing: it stays asleep, and looks again on its next
 * look frame.
 *
 * Awake, it gives its see sound and goes to its see state (its walk,
 * whose `A_Chase` runs at once).
 *
 * The sound isn't played yet (Lesson 53), but a monster whose see sound
 * comes in a set still rolls P_Random to pick one, as vanilla does: the
 * roll is part of every later number.
 *
 * Not built: `threshold = 0` (Lesson 46); the big bosses' see sound
 * heard everywhere (Lesson 54).
 */
export function A_Look(actor: Mobj): void {
  const world = actor.world;
  const targ = actor.subsector.sector.soundtarget;
  let seeyou = false;
  if (targ && targ.flags & MF_SHOOTABLE) {
    actor.target = targ;
    seeyou = actor.flags & MF_AMBUSH ? checkSight(world.level, actor, targ) : true;
  }
  if (!seeyou && !lookForPlayers(world, actor, false)) return;

  // Go into chase state.
  const { seesound } = actor.info;
  if (seesound && SEESOUND_SETS[seesound]) world.rng.pRandom();
  setMobjState(actor, actor.info.seestate);
}

// The eight ways a monster can walk, and none (`dirtype_t`): anticlockwise from east.
export const DI_EAST = 0;
export const DI_NORTHEAST = 1;
export const DI_NORTH = 2;
export const DI_NORTHWEST = 3;
export const DI_WEST = 4;
export const DI_SOUTHWEST = 5;
export const DI_SOUTH = 6;
export const DI_SOUTHEAST = 7;
export const DI_NODIR = 8;

/**
 * One unit's step in each direction (`xspeed`, `yspeed`), fixed: 47000 is
 * about FRACUNIT/√2, so a diagonal step is as long as a straight one.
 */
const xspeed = [FRACUNIT, 47000, 0, -47000, -FRACUNIT, -47000, 0, 47000];
const yspeed = [0, 47000, FRACUNIT, 47000, 0, -47000, -FRACUNIT, -47000];

/**
 * One step of `actor.info.speed` units along `movedir`; true if it got
 * somewhere (or did something instead). Our `P_Move` (p_enemy.c).
 *
 * A step isn't momentum: the monster is put straight at the new spot
 * (`attemptMove`), crossing any walk-over lines on the way, and its feet
 * are put on the floor there. If the spot is no good:
 *
 * - a floating monster (MF_FLOAT) that would fit there between floor and
 *   ceiling (`floatok`: only the step or its own height was wrong) rises or
 *   sinks FLOATSPEED towards that floor instead, and counts it as a move;
 * - otherwise, any special lines its box touched there are tried as if it
 *   pressed use on them (the level's `useSpecialLine`, from the front): a
 *   door opens. Then it has no direction (DI_NODIR), and the move counts if
 *   any of them did something. This is how monsters open doors: by walking
 *   into them.
 */
export function move(actor: Mobj): boolean {
  if (actor.movedir === DI_NODIR) return false;
  if (actor.movedir >>> 0 >= 8) throw new Error('Weird actor->movedir!');

  const { level } = actor;
  const tryx = (actor.x + Math.imul(actor.info.speed, xspeed[actor.movedir]!)) | 0;
  const tryy = (actor.y + Math.imul(actor.info.speed, yspeed[actor.movedir]!)) | 0;
  const tm = attemptMove(level, actor, tryx, tryy);

  if (!tm.moved) {
    // Open any specials.
    if (actor.flags & MF_FLOAT && tm.floatok) {
      // Must adjust height.
      if (actor.z < tm.floorz) actor.z = (actor.z + FLOATSPEED) | 0;
      else actor.z = (actor.z - FLOATSPEED) | 0;
      actor.flags |= MF_INFLOAT;
      return true;
    }
    if (!tm.spechit.length) return false;

    actor.movedir = DI_NODIR;
    let good = false;
    // Last found first, as vanilla counts `numspechit` down.
    for (let i = tm.spechit.length - 1; i >= 0; i--) {
      // If the special is not a door that can be opened, it does nothing.
      if (level.useSpecialLine?.(actor, tm.spechit[i]!, 0)) good = true;
    }
    return good;
  }

  actor.flags &= ~MF_INFLOAT;
  if (!(actor.flags & MF_FLOAT)) actor.z = actor.floorz;
  return true;
}

/**
 * `move`, and if it worked, a fresh count of 0–15 steps (P_Random & 15)
 * before the monster picks a direction again. Our `P_TryWalk` (p_enemy.c).
 */
export function tryWalk(actor: Mobj): boolean {
  if (!move(actor)) return false;
  actor.movecount = actor.world.rng.pRandom() & 15;
  return true;
}

/** Each direction's opposite: what counts as turning right round. */
const opposite = [DI_WEST, DI_SOUTHWEST, DI_SOUTH, DI_SOUTHEAST, DI_EAST, DI_NORTHEAST, DI_NORTH, DI_NORTHWEST, DI_NODIR];

/** The diagonals, indexed by (target south ? 2 : 0) + (target east ? 1 : 0). */
const diags = [DI_NORTHWEST, DI_NORTHEAST, DI_SOUTHWEST, DI_SOUTHEAST];

/** How far off an axis the target may be before that axis counts: 10 units. */
const CHASE_DEADZONE = 10 * FRACUNIT;

/**
 * Picks a new `movedir` towards `actor.target`, and takes a first step
 * along it (`tryWalk`). Our `P_NewChaseDir` (p_enemy.c). Directions are
 * tried in this order, the first that moves winning:
 *
 * 1. the diagonal straight at the target, if it's more than 10 units off
 *    on both axes;
 * 2. the two axes towards it, east/west first, unless the target is
 *    further off north/south, or P_Random comes up over 200 (one time in
 *    five), which swaps them;
 * 3. the way it was already going;
 * 4. every direction in turn, east round to south-east or back, which way
 *    round decided by P_Random & 1;
 * 5. straight back the way it came.
 *
 * Except at 5, the turnaround (the opposite of the old direction) is never
 * tried: a monster that has to back off a wall will try anything else
 * first, which is what makes it look as if it's feeling its way round.
 * Nothing moves: DI_NODIR.
 */
export function newChaseDir(actor: Mobj): void {
  const { target } = actor;
  if (!target) throw new Error('P_NewChaseDir: called with no target');

  const olddir = actor.movedir;
  const turnaround = opposite[olddir]!;
  const deltax = (target.x - actor.x) | 0;
  const deltay = (target.y - actor.y) | 0;
  const d: [number, number, number] = [DI_NODIR, DI_NODIR, DI_NODIR];

  if (deltax > CHASE_DEADZONE) d[1] = DI_EAST;
  else if (deltax < -CHASE_DEADZONE) d[1] = DI_WEST;
  else d[1] = DI_NODIR;

  if (deltay < -CHASE_DEADZONE) d[2] = DI_SOUTH;
  else if (deltay > CHASE_DEADZONE) d[2] = DI_NORTH;
  else d[2] = DI_NODIR;

  // Try direct route.
  if (d[1] !== DI_NODIR && d[2] !== DI_NODIR) {
    actor.movedir = diags[((deltay < 0 ? 1 : 0) << 1) + (deltax > 0 ? 1 : 0)]!;
    if (actor.movedir !== turnaround && tryWalk(actor)) return;
  }

  // Try other directions. (The roll comes first, so it's made every time.)
  if (actor.world.rng.pRandom() > 200 || Math.abs(deltay) > Math.abs(deltax)) {
    const tdir = d[1];
    d[1] = d[2];
    d[2] = tdir;
  }

  if (d[1] === turnaround) d[1] = DI_NODIR;
  if (d[2] === turnaround) d[2] = DI_NODIR;

  if (d[1] !== DI_NODIR) {
    actor.movedir = d[1];
    if (tryWalk(actor)) return; // either moved forward or attacked
  }
  if (d[2] !== DI_NODIR) {
    actor.movedir = d[2];
    if (tryWalk(actor)) return;
  }

  // There is no direct path to the player, so pick another direction.
  if (olddir !== DI_NODIR) {
    actor.movedir = olddir;
    if (tryWalk(actor)) return;
  }

  // Randomly determine direction of search.
  if (actor.world.rng.pRandom() & 1) {
    for (let tdir = DI_EAST; tdir <= DI_SOUTHEAST; tdir++) {
      if (tdir !== turnaround) {
        actor.movedir = tdir;
        if (tryWalk(actor)) return;
      }
    }
  } else {
    for (let tdir = DI_SOUTHEAST; tdir !== DI_EAST - 1; tdir--) {
      if (tdir !== turnaround) {
        actor.movedir = tdir;
        if (tryWalk(actor)) return;
      }
    }
  }

  if (turnaround !== DI_NODIR) {
    actor.movedir = turnaround;
    if (tryWalk(actor)) return;
  }

  actor.movedir = DI_NODIR; // can not move
}

/**
 * An awake monster's walk: the action in every monster's see (walking)
 * states. Our `A_Chase` (p_enemy.c), without its attacks. In order:
 *
 * 1. count `reactiontime` down (the first attack waits for 0);
 * 2. turn 45° towards `movedir`, having first snapped its facing down to a
 *    multiple of 45°: a walking monster always faces one of the eight ways;
 * 3. no target, or one that can't be shot any more (dead): look all round
 *    for a player (`lookForPlayers`, allaround); none, and it goes back to
 *    its spawn state to stand and look;
 * 4. attacked last time (MF_JUSTATTACKED): clear it, and instead of walking
 *    pick a new direction (except on nightmare);
 * 5. one step on: if `movecount` has run out (counted down every call) or
 *    the step is blocked (`move`), choose again (`newChaseDir`), which steps
 *    too;
 * 6. P_Random < 3: its active sound (the mutter, Lesson 53). The roll is
 *    made every call, sound or no sound.
 *
 * Not built yet (Lesson 46): the melee and missile checks between 4 and 5,
 * which is where `reactiontime` and MF_JUSTATTACKED come from; `threshold`
 * (how long it sticks with a monster that hurt it) and, in a netgame,
 * looking for a better target.
 */
export function A_Chase(actor: Mobj): void {
  const world = actor.world;
  if (actor.reactiontime) actor.reactiontime--;

  // Turn towards movement direction if not there yet.
  if (actor.movedir < 8) {
    actor.angle = (actor.angle & (7 << 29)) >>> 0;
    const delta = (actor.angle - (actor.movedir << 29)) | 0;
    if (delta > 0) actor.angle = (actor.angle - ANG90 / 2) >>> 0;
    else if (delta < 0) actor.angle = (actor.angle + ANG90 / 2) >>> 0;
  }

  if (!actor.target || !(actor.target.flags & MF_SHOOTABLE)) {
    // Look for a new target.
    if (lookForPlayers(world, actor, true)) return; // got a new target
    setMobjState(actor, actor.info.spawnstate);
    return;
  }

  // Do not attack twice in a row.
  if (actor.flags & MF_JUSTATTACKED) {
    actor.flags &= ~MF_JUSTATTACKED;
    if (world.skill !== sk_nightmare) newChaseDir(actor);
    return;
  }

  // Chase towards player.
  if (--actor.movecount < 0 || !move(actor)) newChaseDir(actor);

  // Make active sound.
  if (actor.info.activesound && world.rng.pRandom() < 3) {
    // The sound itself: Lesson 53.
  }
}

/**
 * Turns `actor` to face its target, and it's no longer an ambush monster.
 * Our `A_FaceTarget` (p_enemy.c), the first frame of most attacks. A target
 * with MF_SHADOW (a spectre, a player with partial invisibility) is hard
 * to look at: the facing is off by up to ±255 × 2^21 BAM (about ±45°).
 *
 * VANILLA QUIRK: `(P_Random() - P_Random()) << 21`: the left roll first, as
 * the original compiler did (see `jitter` in attack.ts).
 */
export function A_FaceTarget(actor: Mobj): void {
  const { target } = actor;
  if (!target) return;
  actor.flags &= ~MF_AMBUSH;
  actor.angle = pointToAngle2(actor.x, actor.y, target.x, target.y);
  if (target.flags & MF_SHADOW) {
    const rng = actor.world.rng;
    const left = rng.pRandom();
    actor.angle = (actor.angle + ((left - rng.pRandom()) << 21)) >>> 0;
  }
}

/** One monster as the debug views list it: its type, where it stands (map units), its state, and whether it's awake. */
export interface MonsterStatus {
  type: string;
  x: number;
  y: number;
  state: string;
  /** Out of its look (spawn) states: walking, or anything else it does once woken. */
  awake: boolean;
}

/**
 * Every living monster (MF_COUNTKILL, health above 0) in the thinker list,
 * in its order. Not vanilla: the debug hook's view of the AI, so a test
 * can check the browser woke and moved the same monsters as core did. A
 * monster is awake once it has left the states that run `A_Look`.
 */
export function monsterStatus(thinkers: Iterable<Thinker>): MonsterStatus[] {
  const out: MonsterStatus[] = [];
  for (const t of thinkers) {
    if (!(t instanceof Mobj) || t.removed || !(t.flags & MF_COUNTKILL) || t.health <= 0) continue;
    const st = states[t.state]!;
    out.push({ type: t.info.name, x: t.x / FRACUNIT, y: t.y / FRACUNIT, state: st.name, awake: st.action !== 'A_Look' });
  }
  return out;
}
