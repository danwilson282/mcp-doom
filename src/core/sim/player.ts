// The player: the person behind a body. Our slice of p_user.c (P_Thrust,
// P_MovePlayer, P_CalcHeight, P_PlayerThink) and d_player.h (`player_t`).
//
// Vanilla splits a player in two: `player_t` holds what only a person has
// (this tic's cmd, the eyes: viewz, viewheight, deltaviewheight, bob), and
// its `mo`, a map object like any other, is the body (x, y, z, angle,
// momentum, size, floor and ceiling). The body is moved by the mobj
// thinker, in its turn in the thinker list (mobjMove.ts); it points back
// with `mo.player`. Spawning it is `spawnPlayer` (spawn.ts).
import { BT_CHANGE, BT_USE, BT_WEAPONMASK, BT_WEAPONSHIFT, emptyTicCmd, type TicCmd } from '../game/ticcmd';
import type { Level } from '../map/Level';
import { ANG90, angleAdd, FINEANGLES, FINEMASK, toFineIndex } from '../math/angle';
import { FixedMul, FRACUNIT } from '../math/fixed';
import { finecosine, finesine } from '../math/tables';
import { pointInSubsector } from '../render/bsp';
import { S_PLAY, S_PLAY_RUN1 } from './info';
import { maxammo, NUMCARDS, NUMPOWERS, NUMWEAPONS, pw_infrared, pw_invisibility, pw_invulnerability, pw_ironfeet, pw_strength, type WeaponType, wp_chainsaw, wp_fist, wp_nochange, wp_pistol, wp_shotgun, wp_supershotgun } from './items';
import { MF_SHADOW } from './mobjFlags';
import { setThingPosition, unsetThingPosition } from './map';
import type { Mobj } from './Mobj';
import { setMobjState } from './mobjState';
import { emptyPsprite, movePsprites, NUMPSPRITES, type PspDef } from './pspr';
import { playerInSpecialSector } from './specials/sectorSpecials';
import type { UseWorld } from './specials/use';
import { useLines } from './specials/use';

/** The player's radius (p_local.h): 16 map units. */
export const PLAYERRADIUS = 16 * FRACUNIT;

/** How far above the floor the player's eyes are (p_local.h): 41 map units. */
export const VIEWHEIGHT = 41 * FRACUNIT;

/**
 * The 33rd colormap in COLORMAP (r_main.h): every colour as an inverted
 * grey. Invulnerability's view.
 */
export const INVERSECOLORMAP = 32;

/** A player: our `player_t` (d_player.h), the parts built so far. Map values are 16.16 fixed. */
export interface Player {
  /** The body: an `MT_PLAYER` mobj, whose `player` is this. */
  mo: Mobj;
  /** This tic's input. `Game.tick` copies it in, as vanilla's `G_Ticker` does. */
  cmd: TicCmd;
  /** The eyes: where the renderer looks from this tic. Set by `calcHeight`. */
  viewz: number;
  /** Eyes above the feet: VIEWHEIGHT, less for a moment after a step up or a hard landing. */
  viewheight: number;
  /** How fast `viewheight` is getting back to VIEWHEIGHT. */
  deltaviewheight: number;
  /** How far the view bobs this tic, before the sine wave: from the square of the speed, at most MAXBOB. */
  bob: number;
  /** Use was held last tic: a press uses a line once, however long it's held. */
  usedown: boolean;
  /**
   * Hit points, 0–200. Vanilla keeps them twice: here, and on the body
   * (`mo.health`), which is what damage and death read. Pickups set both;
   * damage takes from both, but only this one stops at 0.
   */
  health: number;
  /** Armour points, 0–200. */
  armorpoints: number;
  /** Which armour: 0 none, 1 green (absorbs a third of each hit), 2 blue (half): absorbing is Lesson 47. */
  armortype: number;
  /**
   * Tics of the gold pickup flash left: each pickup adds BONUSADD (6),
   * `playerThink` takes one off a tic, and while it's above 0 the screen is
   * shown through a bonus palette (`playerPalette`).
   */
  bonuscount: number;
  /** Monsters killed this level (`killcount`): the end-of-level tally's kills % (Lesson 52). In single player that includes the ones other monsters killed. */
  killcount: number;
  /** Items picked up this level that count towards the tally (`MF_COUNTITEM`): the end-of-level items % (Lesson 52). */
  itemcount: number;
  /** Secret sectors found this level (`secretcount`): the end-of-level tally's secrets (Lesson 52). */
  secretcount: number;
  /** How much of each ammo (`am_*`) is carried. */
  ammo: number[];
  /** The most of each ammo that can be carried: `maxammo`, doubled by the first backpack. */
  maxammo: number[];
  /** Whether a backpack has been picked up (only the first one doubles `maxammo`). */
  backpack: boolean;
  /** Which of the nine weapons (`wp_*`) are owned. */
  weaponowned: boolean[];
  /** The weapon in hand. */
  readyweapon: WeaponType;
  /**
   * The weapon to switch to once the one in hand is down, or `wp_nochange`.
   * Set by pickups, the weapon keys and running out of ammo; the ready
   * weapon sees it and lowers (`A_WeaponReady`).
   */
  pendingweapon: WeaponType | typeof wp_nochange;
  /** The pictures over the view: the weapon (`ps_weapon`) and its flash (`ps_flash`), each running its own states. */
  psprites: PspDef[];
  /**
   * Fire was held when the weapon was last ready: the rocket launcher and
   * BFG won't fire again until it's let go (`A_WeaponReady`).
   */
  attackdown: boolean;
  /** Shots fired in a row with fire held (`A_ReFire`): 0 for the first. Only the first pistol or chaingun shot of a burst is dead accurate (`gunShot`). */
  refire: number;
  /**
   * Light bands the muzzle flash adds to the whole view: 0, 1 or 2, set by
   * the flash states' `A_Light*`. The renderer reads it (`R_SetupFrame`).
   */
  extralight: number;
  /**
   * Each power-up's counter (`pw_*`), 0 when off. The timers count down a
   * tic at a time in `playerThink`; berserk counts up; the computer map
   * stays at 1.
   */
  powers: number[];
  /** Which of the six keys (`it_*`) are held. */
  cards: boolean[];
  /**
   * The last thing the game had to say to this player ("You need a blue key
   * to open this door"), or null. Set by the sim; the HUD shows and clears
   * it (Lesson 49).
   */
  message: string | null;
  /**
   * The colormap to see everything through, or 0 for the usual lighting: 1
   * with light amplification, INVERSECOLORMAP with invulnerability. Set by
   * `playerThink` every tic; the renderer reads it (`R_SetupFrame`).
   */
  fixedcolormap: number;
}

/** Full health (p_local.h): a stimpack or medikit won't take you past it. */
export const MAXHEALTH = 100;

/**
 * A fresh player in body `mo`: full health, no armour, nothing found, a
 * fist, a pistol and 50 bullets, no power-ups or keys, an empty cmd, eyes at rest VIEWHEIGHT above the feet. The body's health is
 * set from the player's and points back at it. The resets of
 * `G_PlayerReborn` (g_game.c) and the linking half of `P_SpawnPlayer`
 * (p_mobj.c).
 */
export function newPlayer(mo: Mobj): Player {
  const player: Player = {
    mo,
    cmd: emptyTicCmd(),
    viewz: (mo.z + VIEWHEIGHT) | 0,
    viewheight: VIEWHEIGHT,
    deltaviewheight: 0,
    bob: 0,
    usedown: false,
    health: MAXHEALTH,
    armorpoints: 0,
    armortype: 0,
    bonuscount: 0,
    killcount: 0,
    itemcount: 0,
    secretcount: 0,
    // A fist, a pistol and 50 bullets.
    ammo: [50, 0, 0, 0],
    maxammo: [...maxammo],
    backpack: false,
    weaponowned: Array.from({ length: NUMWEAPONS }, (_, w) => w === wp_fist || w === wp_pistol),
    readyweapon: wp_pistol,
    pendingweapon: wp_pistol,
    psprites: Array.from({ length: NUMPSPRITES }, emptyPsprite),
    attackdown: false,
    refire: 0,
    extralight: 0,
    powers: Array<number>(NUMPOWERS).fill(0),
    cards: Array<boolean>(NUMCARDS).fill(false),
    message: null,
    fixedcolormap: 0,
  };
  mo.player = player;
  mo.health = player.health;
  return player;
}

/**
 * Moves `player`'s body to (x, y) (fixed), facing `angle`, at rest with its
 * feet on the floor of the sector under that point, eyes VIEWHEIGHT above
 * them: refiled in its new sector's and block's lists. Not in vanilla: the
 * shell's debug teleport. Like `P_SpawnMobj`, the floor and ceiling come
 * from the one sector under the centre; the first move fixes them up.
 */
export function placePlayer(level: Pick<Level, 'nodes' | 'subsectors' | 'blockmap' | 'blocklinks'>, player: Player, x: number, y: number, angle: number): void {
  const { mo } = player;
  unsetThingPosition(level, mo);
  mo.x = x;
  mo.y = y;
  setThingPosition(level, mo);
  const { sector } = mo.subsector;
  mo.floorz = mo.z = sector.floorheight;
  mo.ceilingz = sector.ceilingheight;
  mo.angle = angle;
  mo.momx = mo.momy = mo.momz = 0;
  player.viewheight = VIEWHEIGHT;
  player.deltaviewheight = 0;
  player.bob = 0;
  player.viewz = (mo.z + VIEWHEIGHT) | 0;
}

/**
 * What the outside world sees of a player: the body's position and motion
 * and the eyes, as plain numbers. For the debug hook, e2e specs and, later,
 * an agent's observation. (A `Player` itself can't be copied as JSON: its
 * body is linked into the level's lists.)
 */
export interface PlayerState {
  x: number;
  y: number;
  z: number;
  angle: number;
  momx: number;
  momy: number;
  momz: number;
  floorz: number;
  ceilingz: number;
  viewz: number;
  viewheight: number;
  deltaviewheight: number;
  bob: number;
}

/** A snapshot of `player`. */
export function playerState({ mo, viewz, viewheight, deltaviewheight, bob }: Player): PlayerState {
  const { x, y, z, angle, momx, momy, momz, floorz, ceilingz } = mo;
  return { x, y, z, angle, momx, momy, momz, floorz, ceilingz, viewz, viewheight, deltaviewheight, bob };
}

/** What the status bar (Lesson 50) and, later, an agent see of a player's stats, as plain numbers. */
export interface PlayerStats {
  health: number;
  /** The body's health: the same as `health` while alive, below 0 once dead. */
  bodyhealth: number;
  armorpoints: number;
  armortype: number;
  killcount: number;
  itemcount: number;
  secretcount: number;
  bonuscount: number;
  /** Ammo carried, and the most that can be, by `am_*`. */
  ammo: number[];
  maxammo: number[];
  backpack: boolean;
  /** Weapons owned, by `wp_*`. */
  weaponowned: boolean[];
  readyweapon: WeaponType;
  pendingweapon: WeaponType | typeof wp_nochange;
  /** Power-up counters, by `pw_*`. */
  powers: number[];
  /** Keys held, by `it_*`. */
  cards: boolean[];
  /** The last message for the player, or null. */
  message: string | null;
  /** The colormap the view is drawn through, 0 for none. */
  fixedcolormap: number;
}

/** A snapshot of `player`'s stats: the arrays are copies. */
export function playerStats(player: Player): PlayerStats {
  const { health, armorpoints, armortype, killcount, itemcount, secretcount, bonuscount, backpack, readyweapon, pendingweapon } = player;
  return {
    health,
    bodyhealth: player.mo.health,
    armorpoints,
    armortype,
    killcount,
    itemcount,
    secretcount,
    bonuscount,
    ammo: [...player.ammo],
    maxammo: [...player.maxammo],
    backpack,
    weaponowned: [...player.weaponowned],
    readyweapon,
    pendingweapon,
    powers: [...player.powers],
    cards: [...player.cards],
    message: player.message,
    fixedcolormap: player.fixedcolormap,
  };
}

/**
 * A ticcmd's forwardmove/sidemove (walk 25, run 50) times this is the thrust
 * in fixed map units: 25 × 2048 = 51200 ≈ 0.78 units per tic, added per tic.
 */
const MOVESCALE = 2048;

/**
 * Pushes the player along `angle` with strength `move` (fixed): adds the
 * push's east–west and north–south parts to the momentum. Our `P_Thrust`.
 */
export function thrust(player: Player, angle: number, move: number): void {
  const { mo } = player;
  const fine = toFineIndex(angle);
  mo.momx = (mo.momx + FixedMul(move, finecosine[fine]!)) | 0;
  mo.momy = (mo.momy + FixedMul(move, finesine[fine]!)) | 0;
}

/**
 * Applies this tic's cmd (`player.cmd`) to the body: turn, then thrust
 * forward and sideways along the new facing, but only with the feet on the
 * ground: in the air you can turn but not steer. Our `P_MovePlayer` (p_user.c).
 * Moving also switches a standing body to its run (`S_PLAY_RUN1`); it
 * stops running when friction stops it (`xyMovement`).
 */
export function movePlayer(player: Player): void {
  const { mo, cmd } = player;
  // angleturn is the top 16 bits of a BAM angle.
  mo.angle = angleAdd(mo.angle, cmd.angleturn << 16);
  const onground = mo.z <= mo.floorz;
  if (cmd.forwardmove && onground) thrust(player, mo.angle, cmd.forwardmove * MOVESCALE);
  // Strafing pushes 90° clockwise of the facing, so a positive sidemove is to the right.
  if (cmd.sidemove && onground) thrust(player, angleAdd(mo.angle, -ANG90), cmd.sidemove * MOVESCALE);
  // A move key held while standing starts the body's run animation (even in the air).
  if ((cmd.forwardmove || cmd.sidemove) && mo.state === S_PLAY) setMobjState(mo, S_PLAY_RUN1);
}

/** The most the view can bob (p_user.c): 16 map units, so the eyes swing ±8. */
export const MAXBOB = 0x100000;

/**
 * Where the eyes are this tic: sets `viewz` (and `bob`, `viewheight`,
 * `deltaviewheight`). Our `P_CalcHeight` (p_user.c). `leveltime` (tics
 * since the level started) drives the bob's wave.
 *
 * - The bob's size is a quarter of the speed squared (no square root:
 *   `momx² + momy²`), capped at MAXBOB. At walking speed it's always capped.
 * - On the ground, the eyes ride a sine wave of half that size, about 20
 *   tics a cycle, and `viewheight` eases back to VIEWHEIGHT after a step up
 *   or a hard landing, never dropping below half of it.
 * - The eyes stay at least 4 units under the ceiling.
 *
 * Not built yet: the no-momentum cheat (`CF_NOMOMENTUM`), and only living
 * players ease (`PST_LIVE`: dying is Lesson 47).
 */
export function calcHeight(player: Player, leveltime: number): void {
  const { mo } = player;
  // Worked out even in the air: the weapon sways with it (Lesson 42).
  player.bob = (FixedMul(mo.momx, mo.momx) + FixedMul(mo.momy, mo.momy)) | 0;
  player.bob >>= 2;
  if (player.bob > MAXBOB) player.bob = MAXBOB;

  if (mo.z > mo.floorz) {
    // In the air (vanilla's `!onground`): no bob, no easing.
    // VANILLA QUIRK: the eyes are clamped under the ceiling and then
    // overwritten, so in the air they aren't clamped at all.
    player.viewz = (mo.z + VIEWHEIGHT) | 0;
    if (player.viewz > mo.ceilingz - 4 * FRACUNIT) player.viewz = (mo.ceilingz - 4 * FRACUNIT) | 0;
    player.viewz = (mo.z + player.viewheight) | 0;
    return;
  }

  // VANILLA QUIRK: FINEANGLES / 20 is 409.6, truncated to 409, so twenty
  // tics come 12 fine angles short of a full turn and the wave slowly drifts.
  const angle = (Math.trunc(FINEANGLES / 20) * leveltime) & FINEMASK;
  const bob = FixedMul(player.bob >> 1, finesine[angle]!);

  // Ease viewheight back towards VIEWHEIGHT.
  player.viewheight = (player.viewheight + player.deltaviewheight) | 0;
  if (player.viewheight > VIEWHEIGHT) {
    player.viewheight = VIEWHEIGHT;
    player.deltaviewheight = 0;
  }
  if (player.viewheight < VIEWHEIGHT / 2) {
    player.viewheight = VIEWHEIGHT / 2;
    if (player.deltaviewheight <= 0) player.deltaviewheight = 1;
  }
  if (player.deltaviewheight) {
    // The push grows by a quarter unit a tic: a squat (negative) turns into
    // a climb, and a climb speeds up. 1, not 0, if it lands on 0 exactly,
    // so the eyes keep climbing.
    player.deltaviewheight = (player.deltaviewheight + FRACUNIT / 4) | 0;
    if (!player.deltaviewheight) player.deltaviewheight = 1;
  }

  player.viewz = (mo.z + player.viewheight + bob) | 0;
  if (player.viewz > mo.ceilingz - 4 * FRACUNIT) player.viewz = (mo.ceilingz - 4 * FRACUNIT) | 0;
}

/**
 * A weapon key asked for weapon `newweapon` (0–7): set it pending, if it's
 * owned and not already in hand, and the weapon in hand will lower and
 * hand over (`A_WeaponReady`). The weapon-change block of `P_PlayerThink`
 * (p_user.c). Two keys do double duty:
 *
 * - the fist's key gives the chainsaw if it's owned, unless the chainsaw is
 *   in hand and the player is berserk (then the fist punches harder);
 * - the shotgun's key gives the super shotgun if it's owned and not in
 *   hand: pressed again, it goes back to the shotgun. (BT_WEAPONMASK's 3
 *   bits can't say 8, so this is the only way to reach it.)
 *
 * Not built: vanilla checks the super shotgun only in Doom II and refuses
 * the plasma gun and BFG in the shareware game (`gamemode`): they can only
 * be owned there by cheating.
 */
export function changeWeapon(player: Player, weapon: WeaponType): void {
  let newweapon = weapon;
  if (newweapon === wp_fist && player.weaponowned[wp_chainsaw] && !(player.readyweapon === wp_chainsaw && player.powers[pw_strength])) {
    newweapon = wp_chainsaw;
  }
  if (newweapon === wp_shotgun && player.weaponowned[wp_supershotgun] && player.readyweapon !== wp_supershotgun) {
    newweapon = wp_supershotgun;
  }
  if (player.weaponowned[newweapon] && newweapon !== player.readyweapon) player.pendingweapon = newweapon;
}

/**
 * One tic for the player, before the thinkers run: turn and thrust by this
 * tic's cmd (unless the body is frozen after a teleport: then the freeze
 * counts down a tic instead), place the eyes, let the sector underfoot act
 * (slime, a secret: `playerInSpecialSector`), then, if use has just been
 * pressed, act on a weapon key (`changeWeapon`), use the line in front (which may start a door in `world`), run
 * the weapon's and flash's states a tic (`movePsprites`), and last count the power-ups and the pickup flash down a tic (berserk counts
 * up; invisibility, as it runs out, takes the body's MF_SHADOW away), and
 * pick the colormap the view is seen through (`fixedcolormap`). Our `P_PlayerThink` (p_user.c),
 * the parts built so far. The body moves later in the same tic, when the thinker list
 * reaches it (`P_Ticker`'s order: players, then thinkers).
 *
 * So the eyes (`viewz`) are placed *before* this tic's move: the frame
 * drawn after a tic shows the body where it now is, with the eyes from the
 * start of the tic. Vanilla does the same.
 */
export function playerThink(world: UseWorld, player: Player, leveltime: number): void {
  // Move around. Reactiontime is used to prevent movement for a bit after a teleport.
  if (player.mo.reactiontime) player.mo.reactiontime--;
  else movePlayer(player);
  calcHeight(player, leveltime);

  if (player.mo.subsector.sector.special) playerInSpecialSector(world, player);

  // Check for weapon change.
  if (player.cmd.buttons & BT_CHANGE) changeWeapon(player, ((player.cmd.buttons & BT_WEAPONMASK) >> BT_WEAPONSHIFT) as WeaponType);

  // Check for use: once per press.
  if (player.cmd.buttons & BT_USE) {
    if (!player.usedown) {
      useLines(world, player);
      player.usedown = true;
    }
  } else {
    player.usedown = false;
  }

  // Cycle psprites.
  movePsprites(world, player);

  // Counters, time-dependent power-ups.
  const { powers } = player;
  // Strength counts up to diminish the fade.
  if (powers[pw_strength]) powers[pw_strength]++;
  if (powers[pw_invulnerability]) powers[pw_invulnerability]--;
  if (powers[pw_invisibility] && !--powers[pw_invisibility]!) player.mo.flags &= ~MF_SHADOW;
  if (powers[pw_infrared]) powers[pw_infrared]--;
  if (powers[pw_ironfeet]) powers[pw_ironfeet]--;
  if (player.bonuscount) player.bonuscount--;

  // Handling colormaps. In a power's last 128 tics (4 × 32) the view
  // flickers: on while bit 3 of the count is set, 8 tics on, 8 off.
  const invuln = powers[pw_invulnerability]!;
  const infrared = powers[pw_infrared]!;
  if (invuln) player.fixedcolormap = invuln > 4 * 32 || invuln & 8 ? INVERSECOLORMAP : 0;
  else if (infrared) player.fixedcolormap = infrared > 4 * 32 || infrared & 8 ? 1 : 0; // almost full bright
  else player.fixedcolormap = 0;
}
