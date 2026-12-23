// Monster brains: hearing, looking and chasing. Our slice of p_enemy.c
// (P_NoiseAlert, P_RecursiveSound, P_LookForPlayers, A_Look, P_Move,
// P_TryWalk, P_NewChaseDir, A_Chase, A_FaceTarget), the attacks, and the
// pain and death actions (A_Pain, A_Scream, A_XScream, A_PlayerScream, A_Fall).
import { type SfxName, startSound } from '../audio/sounds';
import { sk_nightmare } from '../game/skill';
import { MAXRADIUS } from '../map/groupLines';
import type { Level } from '../map/Level';
import { MAPBLOCKSHIFT } from '../map/loadBlockmap';
import { ML_SOUNDBLOCK, ML_TWOSIDED, type Sector } from '../map/types';
import { ANG180, ANG270, ANG90, toFineIndex } from '../math/angle';
import { FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { mobjinfo, mobjType, S_NULL, stateNum, states } from './info';
import { pointToAngle2 } from '../math/pointToAngle';
import { finecosine, finesine } from '../math/tables';
import { aimLineAttack, lineAttack, MELEERANGE, MISSILERANGE, radiusAttack, spawnPuff } from './attack';
import { blockThingsIterator } from './blockIter';
import { damageMobj } from './interaction';
import { approxDistance, attemptMove, checkPosition, lineOpening, setThingPosition, tryMove, unsetThingPosition } from './map';
import { spawnMissile } from './missiles';
import { spawnMobj } from './spawn';
import { FLOATSPEED } from './mobjMove';
import { Mobj, type MobjWorld } from './Mobj';
import type { MobjInfo } from './info';
import { MF_AMBUSH, MF_CORPSE, MF_COUNTKILL, MF_FLOAT, MF_INFLOAT, MF_JUSTATTACKED, MF_JUSTHIT, MF_SHADOW, MF_SHOOTABLE, MF_SKULLFLY, MF_SOLID } from './mobjFlags';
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

// The monsters whose missile range is special (`P_CheckMissileRange`).
const MT_VILE = mobjType('MT_VILE');
const MT_UNDEAD = mobjType('MT_UNDEAD');
const MT_CYBORG = mobjType('MT_CYBORG');
const MT_SPIDER = mobjType('MT_SPIDER');
const MT_SKULL = mobjType('MT_SKULL');

/**
 * Is `actor`'s target close enough to bite? Our `P_CheckMeleeRange`
 * (p_enemy.c): nearer than MELEERANGE − 20 plus the target's radius (60
 * units for a player, by `approxDistance`), and in sight.
 *
 * VANILLA QUIRK: the radius is the target type's (`info.radius`), not the
 * thing's own: a corpse, cut to a quarter height, keeps its full radius.
 */
export function checkMeleeRange(actor: Mobj): boolean {
  const pl = actor.target;
  if (!pl) return false;
  const dist = approxDistance((pl.x - actor.x) | 0, (pl.y - actor.y) | 0);
  if (dist >= MELEERANGE - 20 * FRACUNIT + pl.info.radius) return false;
  return checkSight(actor.level, actor, pl);
}

/**
 * Shall `actor` fire at its target from here? Our `P_CheckMissileRange`
 * (p_enemy.c). In order:
 *
 * - it must see the target;
 * - just hurt (MF_JUSTHIT, cleared): yes, fight back at once;
 * - still in `reactiontime`: no;
 * - otherwise a P_Random roll against the distance in whole units, less
 *   64, less 128 more if it has no melee attack (so it fires more), with
 *   per-type tweaks (an arch-vile never beyond 896; a revenant never under
 *   196, then halved; lost souls, the cyberdemon and the mastermind
 *   halved), capped at 200 (160 for the cyberdemon): a roll under it is
 *   "not this time". At point-blank range it always fires; from far off,
 *   about one call in five.
 */
export function checkMissileRange(actor: Mobj): boolean {
  const target = actor.target!;
  if (!checkSight(actor.level, actor, target)) return false;

  if (actor.flags & MF_JUSTHIT) {
    // The target just hit the enemy, so fight back!
    actor.flags &= ~MF_JUSTHIT;
    return true;
  }
  if (actor.reactiontime) return false; // do not attack yet

  let dist = (approxDistance((actor.x - target.x) | 0, (actor.y - target.y) | 0) - 64 * FRACUNIT) | 0;
  if (actor.info.meleestate === S_NULL) dist = (dist - 128 * FRACUNIT) | 0; // no melee attack, so fire more
  dist >>= FRACBITS;

  if (actor.type === MT_VILE && dist > 14 * 64) return false; // too far away
  if (actor.type === MT_UNDEAD) {
    if (dist < 196) return false; // close for fist attack
    dist >>= 1;
  }
  if (actor.type === MT_CYBORG || actor.type === MT_SPIDER || actor.type === MT_SKULL) dist >>= 1;
  if (dist > 200) dist = 200;
  if (actor.type === MT_CYBORG && dist > 160) dist = 160;

  return actor.world.rng.pRandom() >= dist;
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

/** The see and death sounds that come in sets: the zombies' in threes, the imps' in twos. */
const SOUND_SETS: readonly (readonly SfxName[])[] = [
  ['posit1', 'posit2', 'posit3'],
  ['bgsit1', 'bgsit2'],
  ['podth1', 'podth2', 'podth3'],
  ['bgdth1', 'bgdth2'],
];

/**
 * A monster's see or death sound. One from a set is swapped for any of the
 * set (`P_Random() % n`), so a crowd doesn't all sound the same. That's the
 * sim's own roll: which shout you hear is part of what a demo replays.
 * The two big bosses' have no origin, so they're heard at full volume
 * wherever you are.
 */
function voice(actor: Mobj, sfx: SfxName): void {
  const set = SOUND_SETS.find((s) => s.includes(sfx));
  const chosen = set ? set[actor.world.rng.pRandom() % set.length]! : sfx;
  startSound(actor.world, actor.type === MT_SPIDER || actor.type === MT_CYBORG ? null : actor, chosen);
}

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
 * Any grudge is forgotten first (`threshold` 0), so the next to hurt it
 * becomes its target.
 */
export function A_Look(actor: Mobj): void {
  const world = actor.world;
  actor.threshold = 0; // any shot will wake up
  const targ = actor.subsector.sector.soundtarget;
  let seeyou = false;
  if (targ && targ.flags & MF_SHOOTABLE) {
    actor.target = targ;
    seeyou = actor.flags & MF_AMBUSH ? checkSight(world.level, actor, targ) : true;
  }
  if (!seeyou && !lookForPlayers(world, actor, false)) return;

  // Go into chase state.
  const { seesound } = actor.info;
  if (seesound) voice(actor, seesound);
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
 * states. Our `A_Chase` (p_enemy.c). In order:
 *
 * 1. count `reactiontime` down (it may not fire until it's 0);
 * 2. turn 45° towards `movedir`, having first snapped its facing down to a
 *    multiple of 45°: a walking monster always faces one of the eight ways;
 * 3. no target, or one that can't be shot any more (dead): look all round
 *    for a player (`lookForPlayers`, allaround); none, and it goes back to
 *    its spawn state to stand and look;
 * 4. attacked last time (MF_JUSTATTACKED): clear it, and instead of
 *    attacking again pick a new direction (except on nightmare);
 * 5. a melee attack, if it has one and the target is in reach
 *    (`checkMeleeRange`);
 * 6. a ranged ("missile") attack, if it has one, has no steps left to walk
 *    (`movecount`; nightmare doesn't wait) and `checkMissileRange` says
 *    so; then MF_JUSTATTACKED, so it walks before the next;
 * 7. one step on: if `movecount` has run out (counted down every call) or
 *    the step is blocked (`move`), choose again (`newChaseDir`), which steps
 *    too;
 * 8. P_Random < 3: its active sound (the mutter). The roll is
 *    made every call, sound or no sound.
 *
 * Between 1 and 2 the grudge wears off: `threshold` goes down by 1, or
 * straight to 0 if the enemy is dead. Between 6 and 7, in a netgame only,
 * with no grudge and its target out of sight, it looks for a player it can
 * see. In single player it never changes its mind by itself: after a fight
 * it goes on hunting the monster that hurt it, until that dies or someone
 * else hurts it.
 *
 * Not built: `-fast` (`fastparm`), which acts like nightmare here.
 */
export function A_Chase(actor: Mobj): void {
  const world = actor.world;
  if (actor.reactiontime) actor.reactiontime--;

  // Modify target threshold.
  if (actor.threshold) {
    if (!actor.target || actor.target.health <= 0) actor.threshold = 0;
    else actor.threshold--;
  }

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

  // Check for melee attack.
  if (actor.info.meleestate !== S_NULL && checkMeleeRange(actor)) {
    if (actor.info.attacksound) startSound(world, actor, actor.info.attacksound);
    setMobjState(actor, actor.info.meleestate);
    return;
  }

  // Check for missile attack: not while it still has steps to walk (except
  // on nightmare), and only if the roll says so.
  if (actor.info.missilestate !== S_NULL && (world.skill >= sk_nightmare || !actor.movecount) && checkMissileRange(actor)) {
    setMobjState(actor, actor.info.missilestate);
    actor.flags |= MF_JUSTATTACKED;
    return;
  }

  // Possibly choose another target.
  if (world.netgame && !actor.threshold && !checkSight(world.level, actor, actor.target)) {
    if (lookForPlayers(world, actor, true)) return; // got a new target
  }

  // Chase towards player.
  if (--actor.movecount < 0 || !move(actor)) newChaseDir(actor);

  // Make active sound.
  if (actor.info.activesound && world.rng.pRandom() < 3) startSound(world, actor, actor.info.activesound);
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

/**
 * The spray on a monster's bullet: `(P_Random − P_Random) << 20`, up to
 * about ±22° (twice a player's unaimed pistol). VANILLA QUIRK: the left
 * roll first, as in `jitter` (attack.ts).
 */
function bulletSpread(actor: Mobj): number {
  const left = actor.world.rng.pRandom();
  return (left - actor.world.rng.pRandom()) << 20;
}

/** One monster bullet along `angle` (already sprayed) with `slope`: ((P_Random % 5) + 1) × 3 damage, 3–15. */
function monsterBullet(actor: Mobj, angle: number, slope: number): void {
  const damage = ((actor.world.rng.pRandom() % 5) + 1) * 3;
  lineAttack(actor.world, actor, angle >>> 0, MISSILERANGE, slope, damage);
}

/**
 * A zombie's shot: face the target, autoaim along that (`aimLineAttack`),
 * then one bullet, sprayed. Our `A_PosAttack` (p_enemy.c).
 */
export function A_PosAttack(actor: Mobj): void {
  if (!actor.target) return;
  zombieShot(actor, 'pistol');
}

/** The one bullet of a zombie or a chaingunner, with its bang. */
function zombieShot(actor: Mobj, sfx: SfxName): void {
  startSound(actor.world, actor, sfx);
  A_FaceTarget(actor);
  const angle = actor.angle;
  const { slope } = aimLineAttack(actor.level, actor, angle, MISSILERANGE);
  monsterBullet(actor, angle + bulletSpread(actor), slope);
}

/** A chaingunner's shot, one of its burst: a zombie's bullet with a shotgun's bang. Our `A_CPosAttack` (p_enemy.c). */
export function A_CPosAttack(actor: Mobj): void {
  if (!actor.target) return;
  zombieShot(actor, 'shotgn');
}

/**
 * A shotgunner's (and the spider mastermind's) shot: face, aim once, then
 * three pellets, each with its own spray and damage. Our `A_SPosAttack`
 * (p_enemy.c).
 */
export function A_SPosAttack(actor: Mobj): void {
  if (!actor.target) return;
  startSound(actor.world, actor, 'shotgn');
  A_FaceTarget(actor);
  const bangle = actor.angle;
  const { slope } = aimLineAttack(actor.level, actor, bangle, MISSILERANGE);
  for (let i = 0; i < 3; i++) monsterBullet(actor, bangle + bulletSpread(actor), slope);
}

/**
 * Between shots of a burst: keep firing? Our `A_CPosRefire` (p_enemy.c).
 * It faces the target again; then one roll in `keepOn` out of 256 fires on
 * regardless; otherwise a dead or unseen target sends it back to walking.
 */
function refire(actor: Mobj, keepOn: number): void {
  // Keep firing unless target got out of sight.
  A_FaceTarget(actor);
  if (actor.world.rng.pRandom() < keepOn) return;
  const { target } = actor;
  if (!target || target.health <= 0 || !checkSight(actor.level, actor, target)) setMobjState(actor, actor.info.seestate);
}

/** The chaingunner keeps its burst going: a roll under 40 fires on regardless. Our `A_CPosRefire` (p_enemy.c). */
export function A_CPosRefire(actor: Mobj): void {
  refire(actor, 40);
}

/** The spider mastermind keeps its burst going: only a roll under 10 fires on regardless. Our `A_SpidRefire` (p_enemy.c). */
export function A_SpidRefire(actor: Mobj): void {
  refire(actor, 10);
}

/**
 * A demon's bite: face the target and, if it's still in reach when the
 * jaws close (`checkMeleeRange` again), ((P_Random % 10) + 1) × 4 damage,
 * 4–40. Our `A_SargAttack` (p_enemy.c). Out of reach it rolls nothing.
 */
export function A_SargAttack(actor: Mobj): void {
  if (!actor.target) return;
  A_FaceTarget(actor);
  if (checkMeleeRange(actor)) {
    const damage = ((actor.world.rng.pRandom() % 10) + 1) * 4;
    damageMobj(actor.world, actor.target, damage, actor, actor);
  }
}

// The monsters' projectiles.
const MT_TROOPSHOT = mobjinfo[mobjType('MT_TROOPSHOT')]!;
const MT_HEADSHOT = mobjinfo[mobjType('MT_HEADSHOT')]!;
const MT_BRUISERSHOT = mobjinfo[mobjType('MT_BRUISERSHOT')]!;
const MT_ARACHPLAZ = mobjinfo[mobjType('MT_ARACHPLAZ')]!;
const MT_ROCKET = mobjinfo[mobjType('MT_ROCKET')]!;
const MT_FATSHOT = mobjinfo[mobjType('MT_FATSHOT')]!;
const MT_TRACER = mobjinfo[mobjType('MT_TRACER')]!;
const MT_SMOKE = mobjinfo[mobjType('MT_SMOKE')]!;

/**
 * Claw if in reach, otherwise throw: the shared shape of the imp's,
 * cacodemon's and baron's attacks. In reach (`checkMeleeRange`), `damage`
 * rolled and dealt; otherwise a missile of type `shot` at the target.
 * VANILLA QUIRK: the cacodemon's bite is silent (no `sfx`).
 */
function clawOrThrow(actor: Mobj, target: Mobj, damage: () => number, shot: MobjInfo, sfx: SfxName | null): void {
  if (checkMeleeRange(actor)) {
    if (sfx) startSound(actor.world, actor, sfx);
    damageMobj(actor.world, target, damage(), actor, actor);
    return;
  }
  // Launch a missile.
  spawnMissile(actor.world, actor, target, shot);
}

/** An imp: claw for ((P_Random % 8) + 1) × 3, or a fireball. Our `A_TroopAttack` (p_enemy.c). */
export function A_TroopAttack(actor: Mobj): void {
  const { target } = actor;
  if (!target) return;
  A_FaceTarget(actor);
  clawOrThrow(actor, target, () => ((actor.world.rng.pRandom() % 8) + 1) * 3, MT_TROOPSHOT, 'claw');
}

/** A cacodemon: bite for ((P_Random % 6) + 1) × 10, or a ball of lightning. Our `A_HeadAttack` (p_enemy.c). */
export function A_HeadAttack(actor: Mobj): void {
  const { target } = actor;
  if (!target) return;
  A_FaceTarget(actor);
  clawOrThrow(actor, target, () => ((actor.world.rng.pRandom() % 6) + 1) * 10, MT_HEADSHOT, null);
}

/**
 * A baron or hell knight: claw for ((P_Random % 8) + 1) × 10, or a green
 * fireball. Our `A_BruisAttack` (p_enemy.c). Unlike the others it doesn't
 * call `A_FaceTarget` itself: its attack's first two frames (`S_BOSS_ATK1`,
 * `S_BOSS_ATK2`) already did.
 */
export function A_BruisAttack(actor: Mobj): void {
  const { target } = actor;
  if (!target) return;
  clawOrThrow(actor, target, () => ((actor.world.rng.pRandom() % 8) + 1) * 10, MT_BRUISERSHOT, 'claw');
}

/** An arachnotron: face and fire a plasma ball. Our `A_BspiAttack` (p_enemy.c). */
export function A_BspiAttack(actor: Mobj): void {
  if (!actor.target) return;
  A_FaceTarget(actor);
  spawnMissile(actor.world, actor, actor.target, MT_ARACHPLAZ);
}

/** A cyberdemon: face and fire a rocket (the player's own MT_ROCKET). Our `A_CyberAttack` (p_enemy.c). */
export function A_CyberAttack(actor: Mobj): void {
  if (!actor.target) return;
  A_FaceTarget(actor);
  spawnMissile(actor.world, actor, actor.target, MT_ROCKET);
}

/** How far apart a mancubus fans its fireballs (p_enemy.c): ANG90 / 8, 11.25°. */
export const FATSPREAD = ANG90 / 8;

/** Turns a just-thrown missile by `delta` (BAM), and points its momentum along the new angle; its climb stays. */
function veer(mo: Mobj, delta: number): void {
  mo.angle = (mo.angle + delta) >>> 0;
  const an = toFineIndex(mo.angle);
  mo.momx = FixedMul(mo.info.speed, finecosine[an]!);
  mo.momy = FixedMul(mo.info.speed, finesine[an]!);
}

/** A mancubus raises its guns: it faces the target, and roars. Our `A_FatRaise` (p_enemy.c). */
export function A_FatRaise(actor: Mobj): void {
  A_FaceTarget(actor);
  startSound(actor.world, actor, 'manatk');
}

// The mancubus's three volleys. Each throws two fireballs: `spawnMissile`
// aims each at the target, and the second (or both) is then veered off by
// a fraction of FATSPREAD. VANILLA QUIRK: the mancubus turns itself too,
// but that changes nothing, since `spawnMissile` aims at the target, not
// along the thrower's facing. Like vanilla's, they assume a target.

/** Straight at the target, and FATSPREAD (11.25°) to its left. Our `A_FatAttack1` (p_enemy.c). */
export function A_FatAttack1(actor: Mobj): void {
  A_FaceTarget(actor);
  // Change direction to ...
  actor.angle = (actor.angle + FATSPREAD) >>> 0;
  spawnMissile(actor.world, actor, actor.target!, MT_FATSHOT);
  veer(spawnMissile(actor.world, actor, actor.target!, MT_FATSHOT), FATSPREAD);
}

/** Straight at the target, and 2 × FATSPREAD (22.5°) to its right. Our `A_FatAttack2` (p_enemy.c). */
export function A_FatAttack2(actor: Mobj): void {
  A_FaceTarget(actor);
  // Now here choose opposite deviation.
  actor.angle = (actor.angle - FATSPREAD) >>> 0;
  spawnMissile(actor.world, actor, actor.target!, MT_FATSHOT);
  veer(spawnMissile(actor.world, actor, actor.target!, MT_FATSHOT), -FATSPREAD * 2);
}

/** FATSPREAD / 2 (5.6°) either side of the target. Our `A_FatAttack3` (p_enemy.c). */
export function A_FatAttack3(actor: Mobj): void {
  A_FaceTarget(actor);
  veer(spawnMissile(actor.world, actor, actor.target!, MT_FATSHOT), -FATSPREAD / 2);
  veer(spawnMissile(actor.world, actor, actor.target!, MT_FATSHOT), FATSPREAD / 2);
}

/** A revenant winds up a punch: it faces the target, and swings. Our `A_SkelWhoosh` (p_enemy.c). */
export function A_SkelWhoosh(actor: Mobj): void {
  if (!actor.target) return;
  A_FaceTarget(actor);
  startSound(actor.world, actor, 'skeswg');
}

/** A revenant's punch: if still in reach, ((P_Random % 10) + 1) × 6. Our `A_SkelFist` (p_enemy.c). */
export function A_SkelFist(actor: Mobj): void {
  const { target } = actor;
  if (!target) return;
  A_FaceTarget(actor);
  if (checkMeleeRange(actor)) {
    const damage = ((actor.world.rng.pRandom() % 10) + 1) * 6;
    startSound(actor.world, actor, 'skepch');
    damageMobj(actor.world, target, damage, actor, actor);
  }
}

/**
 * A revenant fires a homing rocket: from 16 units higher than any other
 * monster's throw (48 up), one more step out, chasing the target
 * (`tracer`). Our `A_SkelMissile` (p_enemy.c).
 *
 * VANILLA QUIRK: the extra step is added straight to x and y, without
 * refiling the rocket in its sector and blockmap lists until it next moves.
 */
export function A_SkelMissile(actor: Mobj): void {
  const { target } = actor;
  if (!target) return;
  A_FaceTarget(actor);
  actor.z = (actor.z + 16 * FRACUNIT) | 0; // so missile spawns higher
  const mo = spawnMissile(actor.world, actor, target, MT_TRACER);
  actor.z = (actor.z - 16 * FRACUNIT) | 0; // back to normal
  mo.x = (mo.x + mo.momx) | 0;
  mo.y = (mo.y + mo.momy) | 0;
  mo.tracer = target;
}

/** The most a homing rocket turns in one go (p_enemy.c): 0xC000000, about 16.9°. */
export const TRACEANGLE = 0xc000000;

/**
 * A revenant rocket steers: the action in both of its flying states.
 * Our `A_Tracer` (p_enemy.c). Only on every 4th game tic (`gametic & 3`
 * is 0); otherwise nothing, not even a roll. Then:
 *
 * - a puff on the rocket, and smoke where it was a tic ago, rising 1 unit
 *   a tic, 0–3 tics short;
 * - if its quarry (`tracer`) is still alive: turn up to TRACEANGLE towards
 *   it (snapping onto it when that's less), fly along the new angle, and
 *   nudge the climb 1/8 unit towards the quarry's middle (feet + 40) over
 *   the flight time left.
 *
 * VANILLA QUIRK: it counts the game's tics (`gametic`), not the level's,
 * so whether a rocket steers on a given tic depends on how long the whole
 * game has run. And the puff reads the last hitscan's range
 * (`Level.attackrange`): after a punch, the trail's puffs don't spark.
 */
export function A_Tracer(actor: Mobj): void {
  const world = actor.world;
  if (world.gametic & 3) return;

  // Spawn a puff of smoke behind the rocket.
  spawnPuff(world, actor.x, actor.y, actor.z, actor.level.attackrange);
  const th = spawnMobj(world, (actor.x - actor.momx) | 0, (actor.y - actor.momy) | 0, actor.z, MT_SMOKE);
  th.momz = FRACUNIT;
  th.tics -= world.rng.pRandom() & 3;
  if (th.tics < 1) th.tics = 1;

  // Adjust direction.
  const dest = actor.tracer;
  if (!dest || dest.health <= 0) return;

  // Change angle.
  const exact = pointToAngle2(actor.x, actor.y, dest.x, dest.y);
  if (exact !== actor.angle) {
    if (((exact - actor.angle) >>> 0) > 0x80000000) {
      actor.angle = (actor.angle - TRACEANGLE) >>> 0;
      if (((exact - actor.angle) >>> 0) < 0x80000000) actor.angle = exact;
    } else {
      actor.angle = (actor.angle + TRACEANGLE) >>> 0;
      if (((exact - actor.angle) >>> 0) > 0x80000000) actor.angle = exact;
    }
  }
  const fine = toFineIndex(actor.angle);
  actor.momx = FixedMul(actor.info.speed, finecosine[fine]!);
  actor.momy = FixedMul(actor.info.speed, finesine[fine]!);

  // Change slope.
  let dist = approxDistance((dest.x - actor.x) | 0, (dest.y - actor.y) | 0);
  dist = Math.trunc(dist / actor.info.speed);
  if (dist < 1) dist = 1;
  const slope = Math.trunc(((dest.z + 40 * FRACUNIT - actor.z) | 0) / dist);
  if (slope < actor.momz) actor.momz = (actor.momz - FRACUNIT / 8) | 0;
  else actor.momz = (actor.momz + FRACUNIT / 8) | 0;
}

/** How fast a lost soul charges (p_enemy.c): 20 units a tic. */
export const SKULLSPEED = 20 * FRACUNIT;

/**
 * A lost soul throws itself at its target. Our `A_SkullAttack` (p_enemy.c).
 *
 * It's a missile's aim (`spawnMissile`) on the monster's own body: along its
 * facing at SKULLSPEED, climbing so as to arrive level with the target's
 * middle. MF_SKULLFLY then makes the movement code treat it as a missile: no
 * friction, no steering, until it hits something (`checkThing`,
 * `xyMovement`).
 */
export function A_SkullAttack(actor: Mobj): void {
  const dest = actor.target;
  if (!dest) return;
  actor.flags |= MF_SKULLFLY;
  if (actor.info.attacksound) startSound(actor.world, actor, actor.info.attacksound);
  A_FaceTarget(actor);
  const an = toFineIndex(actor.angle);
  actor.momx = FixedMul(SKULLSPEED, finecosine[an]!);
  actor.momy = FixedMul(SKULLSPEED, finesine[an]!);
  let dist = Math.trunc(approxDistance((dest.x - actor.x) | 0, (dest.y - actor.y) | 0) / SKULLSPEED);
  if (dist < 1) dist = 1;
  actor.momz = Math.trunc(((dest.z + (dest.height >> 1) - actor.z) | 0) / dist);
}

/** No new soul is spat with more than this many on the level (`A_PainShootSkull`). */
const MAXSOULS = 20;

/** Enough to kill a soul that has no room to appear. */
const STILLBORN_DAMAGE = 10000;

/**
 * Spits one lost soul out of `actor` along `angle`, already charging at
 * `actor`'s target. Our `A_PainShootSkull` (p_enemy.c).
 *
 * It appears just clear of both bodies (1½ times their radii, plus 4) and 8
 * units up. If it doesn't fit there it's killed at once, so a pain
 * elemental with its face to a wall wastes its attack.
 *
 * VANILLA QUIRK: the limit is "more than 20", so a level can reach 21, and
 * every soul counts: the map's own, and dying ones until they've burnt out.
 *
 * VANILLA QUIRK: only the spot itself is checked, not the way there, so a
 * soul can appear on the far side of a thin wall.
 */
function painShootSkull(actor: Mobj, angle: number): void {
  // Count total number of skulls currently on the level.
  let count = 0;
  for (const t of actor.world.thinkers) if (t instanceof Mobj && !t.removed && t.type === MT_SKULL) count++;
  if (count > MAXSOULS) return;

  // Okay, there's place for another one.
  const info = mobjinfo[MT_SKULL]!;
  const an = toFineIndex(angle);
  const prestep = (4 * FRACUNIT + Math.trunc((3 * (actor.info.radius + info.radius)) / 2)) | 0;
  const x = (actor.x + FixedMul(prestep, finecosine[an]!)) | 0;
  const y = (actor.y + FixedMul(prestep, finesine[an]!)) | 0;
  const skull = spawnMobj(actor.world, x, y, (actor.z + 8 * FRACUNIT) | 0, info);

  // Check for movements.
  if (!tryMove(actor.level, skull, skull.x, skull.y)) {
    damageMobj(actor.world, skull, STILLBORN_DAMAGE, actor, actor); // kill it immediately
    return;
  }
  skull.target = actor.target;
  A_SkullAttack(skull);
}

/** A pain elemental spits a lost soul at its target. Our `A_PainAttack` (p_enemy.c). */
export function A_PainAttack(actor: Mobj): void {
  if (!actor.target) return;
  A_FaceTarget(actor);
  painShootSkull(actor, actor.angle);
}

/** A dying pain elemental bursts: not solid any more, and three last souls, left, behind and right. Our `A_PainDie` (p_enemy.c). */
export function A_PainDie(actor: Mobj): void {
  A_Fall(actor);
  painShootSkull(actor, (actor.angle + ANG90) >>> 0);
  painShootSkull(actor, (actor.angle + ANG180) >>> 0);
  painShootSkull(actor, (actor.angle + ANG270) >>> 0);
}

const S_VILE_HEAL1 = stateNum('S_VILE_HEAL1');

/**
 * The corpse an arch-vile about to step to (x, y) can raise, or null. Our
 * `PIT_VileCheck` (p_enemy.c), over the blocks around the spot. The first
 * thing found that:
 *
 * - is a corpse, lying still (its last death frame, which lasts forever);
 * - is of a type that can be raised (`raisestate`: not the two bosses, lost
 *   souls or other arch-viles. Pain elementals have one, but burn away and
 *   leave no body);
 * - is within reach: closer than the two radii on both axes;
 * - has room to stand up again where it lies (`checkPosition`).
 */
function corpseToRaise(level: Level, x: number, y: number): Mobj | null {
  const { bmaporgx, bmaporgy } = level.blockmap;
  const xl = ((x - bmaporgx - MAXRADIUS * 2) | 0) >> MAPBLOCKSHIFT;
  const xh = ((x - bmaporgx + MAXRADIUS * 2) | 0) >> MAPBLOCKSHIFT;
  const yl = ((y - bmaporgy - MAXRADIUS * 2) | 0) >> MAPBLOCKSHIFT;
  const yh = ((y - bmaporgy + MAXRADIUS * 2) | 0) >> MAPBLOCKSHIFT;

  let found: Mobj | null = null;
  const vileCheck = (thing: Mobj): boolean => {
    if (!(thing.flags & MF_CORPSE)) return true; // not a monster
    if (thing.tics !== -1) return true; // not lying still yet
    if (thing.info.raisestate === S_NULL) return true; // monster doesn't have a raise state
    const maxdist = thing.info.radius + mobjinfo[MT_VILE]!.radius;
    if (Math.abs((thing.x - x) | 0) > maxdist || Math.abs((thing.y - y) | 0) > maxdist) return true; // not actually touching

    thing.momx = thing.momy = 0;
    thing.height <<= 2;
    const fits = checkPosition(level, thing, thing.x, thing.y) !== null;
    thing.height >>= 2;
    if (!fits) return true; // doesn't fit here
    found = thing;
    return false; // got one, so stop checking
  };
  for (let bx = xl; bx <= xh; bx++) {
    for (let by = yl; by <= yh; by++) if (!blockThingsIterator(level, bx, by, vileCheck)) return found;
  }
  return null;
}

/**
 * An arch-vile's walk: raise a corpse if there's one by its next step,
 * otherwise an ordinary `A_Chase`. Our `A_VileChase` (p_enemy.c).
 *
 * The body never stopped being the same mobj, so raising it is putting its
 * numbers back: its type's flags and full health, the height that dying
 * quartered, no target (it looks for a new one), and its death animation
 * played backwards (`raisestate`), ending in its walk.
 *
 * VANILLA QUIRK: the height is multiplied by 4 instead of read from the
 * type, and the radius isn't touched. A body crushed to gibs has 0 for
 * both, so it gets up as a "ghost" that walks through walls and that shots
 * pass through (only blasts hurt it).
 *
 * VANILLA QUIRK: a raised monster still counts when it's killed again, so the
 * end-of-level kills can pass 100%.
 */
export function A_VileChase(actor: Mobj): void {
  if (actor.movedir !== DI_NODIR) {
    // Check for corpses to raise.
    const { speed } = actor.info;
    const x = (actor.x + Math.imul(speed, xspeed[actor.movedir]!)) | 0;
    const y = (actor.y + Math.imul(speed, yspeed[actor.movedir]!)) | 0;
    const corpse = corpseToRaise(actor.level, x, y);
    if (corpse) {
      // Got one! Face it, not the enemy.
      const temp = actor.target;
      actor.target = corpse;
      A_FaceTarget(actor);
      actor.target = temp;
      setMobjState(actor, S_VILE_HEAL1);

      startSound(actor.world, corpse, 'slop');
      const { info } = corpse;
      setMobjState(corpse, info.raisestate);
      corpse.height <<= 2;
      corpse.flags = info.flags;
      corpse.health = info.spawnhealth;
      corpse.target = null;
      return;
    }
  }
  // Return to normal attack.
  A_Chase(actor);
}

/** An arch-vile begins its attack: only its chant. Our `A_VileStart` (p_enemy.c). */
export function A_VileStart(actor: Mobj): void {
  startSound(actor.world, actor, 'vilatk');
}

/** How far from its victim the arch-vile's fire stands (p_enemy.c's `24*FRACUNIT`). */
const FIRE_DISTANCE = 24 * FRACUNIT;

const MT_FIRE = mobjType('MT_FIRE');

/**
 * The arch-vile's fire keeps itself in front of its victim's eyes (`tracer`):
 * 24 units along their facing, at their feet's height. Our `A_Fire`
 * (p_enemy.c), every 2 tics. It stays where it is while the arch-vile
 * (`target`) can't see them.
 */
export function A_Fire(actor: Mobj): void {
  const dest = actor.tracer;
  if (!dest) return;
  // Don't move it if the vile lost sight.
  if (!actor.target || !checkSight(actor.level, actor.target, dest)) return;
  const an = toFineIndex(dest.angle);
  unsetThingPosition(actor.level, actor);
  actor.x = (dest.x + FixedMul(FIRE_DISTANCE, finecosine[an]!)) | 0;
  actor.y = (dest.y + FixedMul(FIRE_DISTANCE, finesine[an]!)) | 0;
  actor.z = dest.z;
  setThingPosition(actor.level, actor);
}

/** The fire's first frame: a whoosh, and `A_Fire`. Our `A_StartFire` (p_enemy.c). */
export function A_StartFire(actor: Mobj): void {
  startSound(actor.world, actor, 'flamst');
  A_Fire(actor);
}

/** A crackle, and `A_Fire`. Our `A_FireCrackle` (p_enemy.c). */
export function A_FireCrackle(actor: Mobj): void {
  startSound(actor.world, actor, 'flame');
  A_Fire(actor);
}

/**
 * The arch-vile lights a fire on its target: the warning. Our
 * `A_VileTarget` (p_enemy.c).
 *
 * VANILLA QUIRK: the fire is spawned at (x, x), a typo for (x, y). `A_Fire`
 * puts it right at once, unless the target has already got out of sight;
 * then it burns at that wrong spot, which may be anywhere on the map.
 */
export function A_VileTarget(actor: Mobj): void {
  const { target } = actor;
  if (!target) return;
  A_FaceTarget(actor);
  const fog = spawnMobj(actor.world, target.x, target.x, target.z, mobjinfo[MT_FIRE]!);
  actor.tracer = fog;
  fog.target = actor;
  fog.tracer = target;
  A_Fire(fog);
}

/**
 * The arch-vile's fire goes off. Our `A_VileAttack` (p_enemy.c), 56 tics
 * after `A_VileTarget`. Nothing happens if the target is out of sight at
 * this moment. Otherwise they take 20, are thrown up at 1000 / mass units a
 * tic (10 for a player), and the fire, moved to the vile's side of them,
 * goes off with a 70-strength blast that also hurts whoever is near.
 *
 * VANILLA QUIRK: the fire's x and y are written without refiling it, so
 * the blast's line-of-sight checks start from the subsector it was in.
 */
export function A_VileAttack(actor: Mobj): void {
  const { target } = actor;
  if (!target) return;
  A_FaceTarget(actor);
  if (!checkSight(actor.level, actor, target)) return;

  startSound(actor.world, actor, 'barexp');
  damageMobj(actor.world, target, 20, actor, actor);
  target.momz = Math.trunc((1000 * FRACUNIT) / target.info.mass);

  const fire = actor.tracer;
  if (!fire) return;
  // Move the fire between the vile and the player.
  const an = toFineIndex(actor.angle);
  fire.x = (target.x - FixedMul(FIRE_DISTANCE, finecosine[an]!)) | 0;
  fire.y = (target.y - FixedMul(FIRE_DISTANCE, finesine[an]!)) | 0;
  radiusAttack(actor.world, fire, actor, 70);
}

/** The cyberdemon's hoof lands, and it walks on. Our `A_Hoof` (p_enemy.c). */
export function A_Hoof(actor: Mobj): void {
  startSound(actor.world, actor, 'hoof');
  A_Chase(actor);
}

/** The cyberdemon's and spider mastermind's metal foot lands, and it walks on. Our `A_Metal` (p_enemy.c). */
export function A_Metal(actor: Mobj): void {
  startSound(actor.world, actor, 'metal');
  A_Chase(actor);
}

/** The arachnotron's small metal feet land, and it walks on. Our `A_BabyMetal` (p_enemy.c). */
export function A_BabyMetal(actor: Mobj): void {
  startSound(actor.world, actor, 'bspwlk');
  A_Chase(actor);
}

/**
 * A flinching monster yelps (`painsound`), on its second pain frame. Our
 * `A_Pain` (p_enemy.c). The player's too.
 */
export function A_Pain(actor: Mobj): void {
  if (actor.info.painsound) startSound(actor.world, actor, actor.info.painsound);
}

/**
 * A dying monster screams, usually on its second death frame. Our
 * `A_Scream` (p_enemy.c).
 */
export function A_Scream(actor: Mobj): void {
  const { deathsound } = actor.info;
  if (deathsound) voice(actor, deathsound);
}

/** A gibbed monster's squelch, instead of a scream: `A_XScream` (p_enemy.c). The same sound for all, no roll. */
export function A_XScream(actor: Mobj): void {
  startSound(actor.world, actor, 'slop');
}

/**
 * The player's death cry: `A_PlayerScream` (p_enemy.c). A worse one for a
 * death below -50 health that didn't gib them, in Doom II only (a WAD with
 * MAPxx maps: vanilla's `gamemode == commercial`), whose WAD has the sound.
 */
export function A_PlayerScream(actor: Mobj): void {
  const worse = actor.level.name.startsWith('MAP') && actor.health < -50;
  startSound(actor.world, actor, worse ? 'pdiehi' : 'pldeth');
}

/**
 * A dying monster hits the ground: it's not solid any more, so it can be
 * walked over. Our `A_Fall` (p_enemy.c), a few frames into every death.
 */
export function A_Fall(actor: Mobj): void {
  actor.flags &= ~MF_SOLID;
}

/** One monster as the debug views list it: its type, where it stands (map units), its state, whether it's awake, and who it's after. */
export interface MonsterStatus {
  type: string;
  x: number;
  y: number;
  state: string;
  /** Out of its look (spawn) states: walking, or anything else it does once woken. */
  awake: boolean;
  /** The type of whoever it's after: MT_PLAYER, another monster's type in a fight, or null. */
  target: string | null;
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
    out.push({ type: t.info.name, x: t.x / FRACUNIT, y: t.y / FRACUNIT, state: st.name, awake: st.action !== 'A_Look', target: t.target?.info.name ?? null });
  }
  return out;
}
