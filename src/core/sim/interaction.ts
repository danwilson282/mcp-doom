// Things touching, getting hurt and dying. Our slice of p_inter.c:
// picking up health, armour, ammo, weapons, power-ups and keys
// (P_TouchSpecialThing, P_GiveBody, P_GiveArmor, P_GiveAmmo, P_GiveWeapon,
// P_GivePower, P_GiveCard), and P_DamageMobj and P_KillMobj: hurting and
// killing, by a crusher or slime or by a shot (Lesson 42b), with the push
// away from whatever hit it (kickback) and the grudge against whoever did
// it (infighting). For a player (Lesson 47): armour, the red flash, god mode,
// half damage on the easiest skill, and dying.
import { type SfxName, startSound } from '../audio/sounds';
import { sk_baby, sk_nightmare } from '../game/skill';
import { ANG180, toFineIndex } from '../math/angle';
import { FixedMul, FRACUNIT } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { finecosine, finesine } from '../math/tables';
import { mobjinfo, mobjType, S_NULL, sprnames } from './info';
import {
  am_cell,
  am_clip,
  am_misl,
  am_noammo,
  am_shell,
  type AmmoType,
  type CardType,
  clipammo,
  INFRATICS,
  INVISTICS,
  INVULNTICS,
  IRONTICS,
  it_bluecard,
  it_blueskull,
  it_redcard,
  it_redskull,
  it_yellowcard,
  it_yellowskull,
  NUMAMMO,
  type PowerType,
  pw_allmap,
  pw_infrared,
  pw_invisibility,
  pw_invulnerability,
  pw_ironfeet,
  pw_strength, weaponinfo, type WeaponType, wp_bfg, wp_chaingun, wp_chainsaw, wp_fist, wp_missile, wp_pistol, wp_plasma, wp_shotgun, wp_supershotgun } from './items';
import type { Mobj, MobjWorld } from './Mobj';
import { removeMobj, setMobjState } from './mobjState';
import { MF_CORPSE, MF_COUNTITEM, MF_COUNTKILL, MF_DROPOFF, MF_DROPPED, MF_FLOAT, MF_JUSTHIT, MF_NOCLIP, MF_NOGRAVITY, MF_SHADOW, MF_SHOOTABLE, MF_SKULLFLY, MF_SOLID } from './mobjFlags';
import { CF_GODMODE, MAXHEALTH, type Player, PST_DEAD } from './player';
import { dropWeapon } from './pspr';
import { ONFLOORZ, spawnMobj, type World } from './spawn';

/** How much each pickup adds to the gold flash (`bonuscount`), in tics (p_inter.c). */
export const BONUSADD = 6;

/**
 * Heals `player` by `num`, but not past MAXHEALTH (100); false, and no
 * change, if they're already at 100 or more. Our `P_GiveBody` (p_inter.c):
 * stimpacks and medikits. Health bonuses and soulspheres go past 100 and
 * don't use it.
 */
export function giveBody(player: Player, num: number): boolean {
  if (player.health >= MAXHEALTH) return false;
  player.health += num;
  if (player.health > MAXHEALTH) player.health = MAXHEALTH;
  player.mo.health = player.health;
  return true;
}

/**
 * Puts `player` in armour of type `armortype` (1 green, 2 blue) worth
 * 100 × the type in points; false, and no change, if they already have that
 * many points or more. Our `P_GiveArmor` (p_inter.c). Only the points are
 * compared, not the type: green armour is refused over 100 points of blue,
 * but taken over 99 of it, which swaps blue for green.
 */
export function giveArmor(player: Player, armortype: number): boolean {
  const hits = armortype * 100;
  if (player.armorpoints >= hits) return false; // don't pick up
  player.armortype = armortype;
  player.armorpoints = hits;
  return true;
}

/** What picking things up needs from the world: the skill (double ammo) and, for weapons, the kind of game. */
export type PickupWorld = Pick<World, 'skill' | 'netgame' | 'deathmatch' | 'sounds'>;

/**
 * Gives `player` `num` clips of ammo `ammo` (`clipammo` each), or half a
 * clip if `num` is 0 (an item a monster dropped). Doubled on the easiest
 * and the hardest skill; never past the player's `maxammo`. False, and no
 * change, if they're already full (or it's `am_noammo`). Our `P_GiveAmmo`
 * (p_inter.c).
 *
 * If they had none of it before, a better gun that fires it may be lined
 * up (`pendingweapon`), but only from the fist (or the pistol, for shells
 * and cells): someone who still had ammo was on their gun on purpose.
 */
export function giveAmmo(world: Pick<World, 'skill'>, player: Player, ammo: AmmoType | typeof am_noammo, num: number): boolean {
  if (ammo === am_noammo) return false;
  if (player.ammo[ammo] === player.maxammo[ammo]) return false;

  if (num) num *= clipammo[ammo]!;
  else num = clipammo[ammo]! >> 1;
  // Give double ammo in trainer mode; you'll need it in nightmare.
  if (world.skill === sk_baby || world.skill === sk_nightmare) num <<= 1;

  const oldammo = player.ammo[ammo]!;
  player.ammo[ammo] = Math.min(oldammo + num, player.maxammo[ammo]!);

  // If non-zero ammo, don't change up weapons: the player was lower on purpose.
  if (oldammo) return true;

  // We were down to zero, so select a new weapon.
  const { readyweapon, weaponowned } = player;
  switch (ammo) {
    case am_clip:
      if (readyweapon === wp_fist) player.pendingweapon = weaponowned[wp_chaingun] ? wp_chaingun : wp_pistol;
      break;
    case am_shell:
      if ((readyweapon === wp_fist || readyweapon === wp_pistol) && weaponowned[wp_shotgun]) player.pendingweapon = wp_shotgun;
      break;
    case am_cell:
      if ((readyweapon === wp_fist || readyweapon === wp_pistol) && weaponowned[wp_plasma]) player.pendingweapon = wp_plasma;
      break;
    case am_misl:
      if (readyweapon === wp_fist && weaponowned[wp_missile]) player.pendingweapon = wp_missile;
      break;
  }
  return true;
}

/**
 * Gives `player` weapon `weapon` and some of its ammo: two clips, or one if
 * `dropped` (a monster's gun), switching to it (`pendingweapon`) if it's
 * new. True if it gave the weapon or any ammo; false leaves the item on the
 * floor. Our `P_GiveWeapon` (p_inter.c).
 *
 * In a co-op net game a placed (not dropped) weapon stays on the floor
 * forever, for everyone: the first touch gives the weapon, two clips (five
 * in deathmatch, `deathmatch` 1), the switch and the flash, and still
 * returns false so the item isn't removed; later touches give nothing.
 */
export function giveWeapon(world: PickupWorld, player: Player, weapon: WeaponType, dropped: boolean): boolean {
  const { ammo } = weaponinfo[weapon]!;
  if (world.netgame && !dropped) {
    // Leave placed weapons forever on net games. (Vanilla also skips this
    // for `deathmatch == 2`, altdeath, where weapons are picked up as usual;
    // our `deathmatch` is only on or off.)
    if (player.weaponowned[weapon]) return false;
    player.bonuscount += BONUSADD;
    player.weaponowned[weapon] = true;
    giveAmmo(world, player, ammo, world.deathmatch ? 5 : 2);
    player.pendingweapon = weapon;
    return false;
  }

  // Give one clip with a dropped weapon, two clips with a found weapon.
  const gaveammo = ammo !== am_noammo && giveAmmo(world, player, ammo, dropped ? 1 : 2);
  let gaveweapon = false;
  if (!player.weaponowned[weapon]) {
    gaveweapon = true;
    player.weaponowned[weapon] = true;
    player.pendingweapon = weapon;
  }
  return gaveweapon || gaveammo;
}

/**
 * Turns on power-up `power` for `player`. Our `P_GivePower` (p_inter.c).
 *
 * - The timers (invulnerability, invisibility, the radiation suit, light
 *   amplification) start from the top, even if already running:
 *   `INVULNTICS` and the rest. Invisibility also makes the body MF_SHADOW.
 * - Berserk heals as a medikit would, up to 100 (`giveBody`), and starts
 *   its counter at 1: it counts up from there, to fade its red tint.
 * - The computer map turns on, and is refused if already on.
 */
export function givePower(player: Player, power: PowerType): boolean {
  switch (power) {
    case pw_invulnerability:
      player.powers[power] = INVULNTICS;
      return true;
    case pw_invisibility:
      player.powers[power] = INVISTICS;
      player.mo.flags |= MF_SHADOW;
      return true;
    case pw_infrared:
      player.powers[power] = INFRATICS;
      return true;
    case pw_ironfeet:
      player.powers[power] = IRONTICS;
      return true;
    case pw_strength:
      giveBody(player, 100);
      player.powers[power] = 1;
      return true;
  }
  if (player.powers[power]) return false; // already got it
  player.powers[power] = 1;
  return true;
}

/**
 * Gives `player` key `card`. Our `P_GiveCard` (p_inter.c). A key already
 * held changes nothing; a new one turns on and *sets* the gold flash to
 * BONUSADD (the pickup then adds BONUSADD again: see `touchSpecialThing`).
 */
export function giveCard(player: Player, card: CardType): void {
  if (player.cards[card]) return;
  player.bonuscount = BONUSADD;
  player.cards[card] = true;
}

/** The keys, by sprite. */
const KEY_ITEMS: Readonly<Record<string, CardType>> = {
  BKEY: it_bluecard,
  YKEY: it_yellowcard,
  RKEY: it_redcard,
  BSKU: it_blueskull,
  YSKU: it_yellowskull,
  RSKU: it_redskull,
};

/** What picking up each item says, by sprite: the `GOT…` strings (d_englsh.h, linuxdoom-1.10, GPL-2.0). */
const PICKUP_MESSAGES: Readonly<Record<string, string>> = {
  ARM1: 'Picked up the armor.',
  ARM2: 'Picked up the MegaArmor!',
  BON1: 'Picked up a health bonus.',
  BON2: 'Picked up an armor bonus.',
  SOUL: 'Supercharge!',
  MEGA: 'MegaSphere!',
  STIM: 'Picked up a stimpack.',
  MEDI: 'Picked up a medikit.',
  BKEY: 'Picked up a blue keycard.',
  YKEY: 'Picked up a yellow keycard.',
  RKEY: 'Picked up a red keycard.',
  BSKU: 'Picked up a blue skull key.',
  YSKU: 'Picked up a yellow skull key.',
  RSKU: 'Picked up a red skull key.',
  PINV: 'Invulnerability!',
  PSTR: 'Berserk!',
  PINS: 'Partial Invisibility',
  SUIT: 'Radiation Shielding Suit',
  PMAP: 'Computer Area Map',
  PVIS: 'Light Amplification Visor',
  CLIP: 'Picked up a clip.',
  AMMO: 'Picked up a box of bullets.',
  SHEL: 'Picked up 4 shotgun shells.',
  SBOX: 'Picked up a box of shotgun shells.',
  ROCK: 'Picked up a rocket.',
  BROK: 'Picked up a box of rockets.',
  CELL: 'Picked up an energy cell.',
  CELP: 'Picked up an energy cell pack.',
  BPAK: 'Picked up a backpack full of ammo!',
  BFUG: 'You got the BFG9000!  Oh, yes.',
  MGUN: 'You got the chaingun!',
  CSAW: 'A chainsaw!  Find some meat!',
  LAUN: 'You got the rocket launcher!',
  PLAS: 'You got the plasma gun!',
  SHOT: 'You got the shotgun!',
  SGN2: 'You got the super shotgun!',
};

/** The power-up items, by sprite. */
const POWER_ITEMS: Readonly<Record<string, PowerType>> = {
  PINV: pw_invulnerability,
  PSTR: pw_strength,
  PINS: pw_invisibility,
  SUIT: pw_ironfeet,
  PMAP: pw_allmap,
  PVIS: pw_infrared,
};

/** The weapon items, by sprite. */
const WEAPON_ITEMS: Readonly<Record<string, WeaponType>> = {
  BFUG: wp_bfg,
  MGUN: wp_chaingun,
  CSAW: wp_chainsaw,
  LAUN: wp_missile,
  PLAS: wp_plasma,
  SHOT: wp_shotgun,
  SGN2: wp_supershotgun,
};

/** The weapons a monster can drop: only these look at MF_DROPPED (the chaingunner's, the sergeant's; the super shotgun too, in vanilla's code). */
const DROPPABLE = new Set(['MGUN', 'SHOT', 'SGN2']);

/** The ammo items: the kind of ammo, and how many clips' worth. */
const AMMO_ITEMS: Readonly<Record<string, readonly [AmmoType, number]>> = {
  CLIP: [am_clip, 1], // a clip (half if dropped)
  AMMO: [am_clip, 5], // a box of bullets
  SHEL: [am_shell, 1], // 4 shells
  SBOX: [am_shell, 5], // a box of shells
  ROCK: [am_misl, 1], // a rocket
  BROK: [am_misl, 5], // a box of rockets
  CELL: [am_cell, 1], // an energy cell
  CELP: [am_cell, 5], // a cell pack
};

/**
 * `toucher`, a player's body, has bumped into `special`, an item
 * (`checkThing` calls this through the level's hook). Our
 * `P_TouchSpecialThing` (p_inter.c).
 *
 * Nothing happens if the item is out of reach (higher than the toucher's
 * head, or more than 8 units below its feet) or the toucher is dead. What
 * it is goes by its *sprite*, not its type:
 *
 * | sprite | item | gives |
 * |---|---|---|
 * | ARM1 | green armour | `giveArmor(1)`: 100 points |
 * | ARM2 | blue armour | `giveArmor(2)`: 200 points |
 * | BON1 | health bonus | +1 health, up to 200 |
 * | BON2 | armour bonus | +1 armour, up to 200; green if there was none |
 * | SOUL | soulsphere | +100 health, up to 200 |
 * | MEGA | megasphere | health 200, and blue armour |
 * | STIM | stimpack | `giveBody(10)` |
 * | MEDI | medikit | `giveBody(25)` |
 * | PINV, PSTR, PINS, SUIT, PMAP, PVIS | invulnerability, berserk (and the fist), invisibility, the radiation suit, the computer map, light amplification | `givePower` |
 * | CLIP, AMMO | a clip (half if dropped), a box of bullets | `giveAmmo(am_clip, 1 or 5)` |
 * | SHEL, SBOX, ROCK, BROK, CELL, CELP | shells, rockets, cells: one or a box | `giveAmmo(…, 1 or 5)` |
 * | BPAK | backpack | the first doubles `maxammo`; a clip of each ammo |
 * | SHOT, SGN2, MGUN, LAUN, PLAS, BFUG, CSAW | the weapons | `giveWeapon` |
 * | BKEY, YKEY, RKEY, BSKU, YSKU, RSKU | the keycards and skull keys | `giveCard` |
 *
 * An item that gives nothing (armour, healing, ammo or a power-up you
 * don't need) stays on the floor; so does a weapon in a co-op game, and a key in any net game. One that's taken counts towards the item tally if it has
 * MF_COUNTITEM, leaves the world, and adds BONUSADD to the gold flash.
 *
 * It leaves the player the item's message (`PICKUP_MESSAGES`), for the HUD.
 *
 * And it plays a chime, in the player's own head: `wpnup` for a weapon,
 * `getpow` for the big ones, `itemup` for the rest.
 *
 * Not built yet: vanilla leaves a megasphere alone outside Doom II (`gamemode !=
 * commercial`), which we don't track.
 */
export function touchSpecialThing(world: PickupWorld, special: Mobj, toucher: Mobj): void {
  const delta = (special.z - toucher.z) | 0;
  if (delta > toucher.height || delta < -8 * FRACUNIT) return; // out of reach

  // Only players have MF_PICKUP; vanilla would crash on anything else.
  const { player } = toucher;
  if (!player) throw new Error('P_TouchSpecialThing: toucher is not a player');

  // Dead thing touching. Can happen with a sliding player corpse.
  if (toucher.health <= 0) return;

  const sprite = sprnames[special.sprite]!;
  switch (sprite) {
    // Armour.
    case 'ARM1':
      if (!giveArmor(player, 1)) return;
      break;
    case 'ARM2':
      if (!giveArmor(player, 2)) return;
      break;

    // Bonus items.
    case 'BON1':
      player.health++; // can go over 100%
      if (player.health > 200) player.health = 200;
      player.mo.health = player.health;
      break;
    case 'BON2':
      player.armorpoints++; // can go over 100%
      if (player.armorpoints > 200) player.armorpoints = 200;
      if (!player.armortype) player.armortype = 1;
      break;
    case 'SOUL':
      player.health += 100;
      if (player.health > 200) player.health = 200;
      player.mo.health = player.health;
      break;
    case 'MEGA':
      player.health = 200;
      player.mo.health = player.health;
      giveArmor(player, 2);
      break;

    // Medikits, heals.
    case 'STIM':
      if (!giveBody(player, 10)) return;
      break;
    case 'MEDI':
      // VANILLA QUIRK: the "medikit that you REALLY need!" message is chosen
      // by `health < 25` *after* the 25 are given: even from 0 health
      // that's 25, so it never shows, and we leave it out.
      if (!giveBody(player, 25)) return;
      break;

    // Power-ups.
    case 'PINV':
    case 'PSTR':
    case 'PINS':
    case 'SUIT':
    case 'PMAP':
    case 'PVIS':
      if (!givePower(player, POWER_ITEMS[sprite]!)) return;
      // Berserk puts the fist in your hand: it's what berserk makes strong.
      if (sprite === 'PSTR' && player.readyweapon !== wp_fist) player.pendingweapon = wp_fist;
      break;

    // Ammo.
    case 'CLIP':
    case 'AMMO':
    case 'SHEL':
    case 'SBOX':
    case 'ROCK':
    case 'BROK':
    case 'CELL':
    case 'CELP': {
      const [ammo, clips] = AMMO_ITEMS[sprite]!;
      // Only a clip has a half-size dropped version: what a zombie leaves.
      const num = sprite === 'CLIP' && special.flags & MF_DROPPED ? 0 : clips;
      if (!giveAmmo(world, player, ammo, num)) return;
      break;
    }
    case 'BPAK':
      if (!player.backpack) {
        for (let i = 0; i < NUMAMMO; i++) player.maxammo[i]! *= 2;
        player.backpack = true;
      }
      for (let i = 0; i < NUMAMMO; i++) giveAmmo(world, player, i as AmmoType, 1);
      break;

    // Weapons.
    case 'BFUG':
    case 'MGUN':
    case 'CSAW':
    case 'LAUN':
    case 'PLAS':
    case 'SHOT':
    case 'SGN2': {
      const dropped = DROPPABLE.has(sprite) && (special.flags & MF_DROPPED) !== 0;
      if (!giveWeapon(world, player, WEAPON_ITEMS[sprite]!, dropped)) return;
      break;
    }

    // Keys: always taken (a second copy just flashes), except in a net
    // game, where they stay on the floor so every player can have one.
    case 'BKEY':
    case 'YKEY':
    case 'RKEY':
    case 'BSKU':
    case 'YSKU':
    case 'RSKU':
      if (!player.cards[KEY_ITEMS[sprite]!]) player.message = PICKUP_MESSAGES[sprite]!;
      giveCard(player, KEY_ITEMS[sprite]!);
      if (world.netgame) return;
      break;

    default:
      throw new Error('P_SpecialThing: Unknown gettable thing');
  }

  if (!(sprite in KEY_ITEMS)) player.message = PICKUP_MESSAGES[sprite]!;
  if (special.flags & MF_COUNTITEM) player.itemcount++;
  removeMobj(special);
  player.bonuscount += BONUSADD;
  startSound(world, null, pickupSound(sprite));
}

/** The chime for picking up the item with this sprite. */
function pickupSound(sprite: string): SfxName {
  if (sprite in WEAPON_ITEMS) return 'wpnup';
  return sprite in POWER_ITEMS || sprite === 'SOUL' || sprite === 'MEGA' ? 'getpow' : 'itemup';
}

/**
 * How long a monster sticks with whoever hurt it (p_local.h), in `A_Chase`
 * calls: `threshold`'s start. A call is every 2–4 tics for most monsters'
 * walks, so 100 is about 6–11 seconds.
 */
export const BASETHRESHOLD = 100;

/** The arch-vile: nobody turns on it, and it holds no grudges. */
const MT_VILE = mobjType('MT_VILE');

/** What hurting a thing needs from the world: dice to roll, and somewhere to drop a dead monster's gun. */
export type DamageWorld = MobjWorld;

/**
 * `target` takes `damage`. `inflictor` is what hit it (a bullet's shooter, a
 * rocket, a crusher: null), `source` who's to blame (the shooter, or null).
 * Our `P_DamageMobj(target, inflictor, source, damage)` (p_inter.c), the
 * parts built so far:
 *
 * - only shootable, living things can be hurt;
 * - a charging lost soul stops dead;
 * - kickback: with an inflictor, the target is pushed straight away from it
 *   by `damage × (FRACUNIT/8) × 100 / mass`, so 1/8 unit a tic per point
 *   on a mass-100 thing (not by a player's chainsaw, which would push
 *   monsters out of reach). A blow that kills, under 40, from more than 64
 *   units below, may (P_Random & 1) instead throw it 4× as hard *towards*
 *   the inflictor, so it falls off its ledge towards you;
 * - a player's health (`player.health`) goes down by `damage`, stopping at 0;
 * - the body's health goes down by `damage`; at 0 or less the thing dies (`killMobj`);
 * - otherwise P_Random decides whether it flinches: a roll under its
 *   `painchance` (out of 256) sends it to its pain state; and it's awake
 *   (`reactiontime` 0: it may attack at once);
 * - the grudge: `source` becomes its `target` for BASETHRESHOLD chase steps,
 *   whoever `source` is. That's all infighting is: a zombie whose bullet
 *   hits an imp is now the imp's target. Not while it already holds a
 *   grudge (`threshold`), except the arch-vile, which always switches; and
 *   nobody turns on themselves or on an arch-vile. If it was asleep it
 *   wakes to its see state.
 *
 * VANILLA QUIRK: "asleep" means exactly in `spawnstate`, the first frame of
 * its idle animation. Hit on the second frame without flinching, it only
 * gets the target, and stands there until its next `A_Look`.
 *
 * The pain roll happens on every hit that doesn't kill, so it has to be
 * here even before monsters fight back: skipping it would shift every
 * later P_Random, and demos (Lesson 57) would drift.
 *
 * For a player, in vanilla's order: the easiest skill halves the hit; it
 * pushes; the episode finale's floor (sector special 11) never takes the
 * last health point; god mode and invulnerability ignore anything under
 * 1000 (a telefrag's 10000 still kills), with no pain roll; armour takes a
 * third (green) or half (blue) and loses that many points; and what's left
 * comes off the health and reddens the screen (`damagecount`).
 *
 * Not built: vanilla also shook a force-feedback mouse here (`I_Tactile`).
 */
export function damageMobj(world: DamageWorld, target: Mobj, hit: number, inflictor: Mobj | null = null, source: Mobj | null = null): void {
  if (!(target.flags & MF_SHOOTABLE)) return; // shouldn't happen...
  if (target.health <= 0) return;
  if (target.flags & MF_SKULLFLY) {
    target.momx = target.momy = target.momz = 0;
  }

  const { player } = target;
  let damage = hit;
  if (player && world.skill === sk_baby) damage >>= 1; // take half damage in trainer mode

  // Some close combat weapons should not inflict thrust and push the
  // victim out of reach, thus kick away unless using the chainsaw.
  if (inflictor && !(target.flags & MF_NOCLIP) && (!source || !source.player || source.player.readyweapon !== wp_chainsaw)) {
    let ang = pointToAngle2(inflictor.x, inflictor.y, target.x, target.y);
    // C's int maths: wraps past 2^31, and the divide rounds towards 0.
    let thrust = (Math.imul(Math.imul(damage, FRACUNIT >> 3), 100) / target.info.mass) | 0;
    // Make fall forwards sometimes.
    if (damage < 40 && damage > target.health && ((target.z - inflictor.z) | 0) > 64 * FRACUNIT && world.rng.pRandom() & 1) {
      ang = (ang + ANG180) >>> 0;
      thrust = Math.imul(thrust, 4);
    }
    const an = toFineIndex(ang);
    target.momx = (target.momx + FixedMul(thrust, finecosine[an]!)) | 0;
    target.momy = (target.momy + FixedMul(thrust, finesine[an]!)) | 0;
  }

  if (player) {
    // End of game hell hack.
    if (target.subsector.sector.special === 11 && damage >= target.health) damage = target.health - 1;
    // Below certain threshold, ignore damage in GOD mode, or with INVUL power.
    if (damage < 1000 && (player.cheats & CF_GODMODE || player.powers[pw_invulnerability])) return;

    if (player.armortype) {
      let saved = Math.trunc(damage / (player.armortype === 1 ? 3 : 2));
      if (player.armorpoints <= saved) {
        // Armor is used up (exactly enough points counts).
        saved = player.armorpoints;
        player.armortype = 0;
      }
      player.armorpoints -= saved;
      damage -= saved;
    }
    // The player's own count of health, which the status bar shows, stops at 0.
    player.health -= damage;
    if (player.health < 0) player.health = 0;

    player.attacker = source;
    player.damagecount += damage; // add damage after armor / invuln
    if (player.damagecount > 100) player.damagecount = 100; // teleport stomp does 10k points...
  }

  target.health -= damage;
  if (target.health <= 0) {
    killMobj(world, target, source);
    return;
  }

  if (world.rng.pRandom() < target.info.painchance && !(target.flags & MF_SKULLFLY)) {
    target.flags |= MF_JUSTHIT; // fight back!
    setMobjState(target, target.info.painstate);
  }
  target.reactiontime = 0; // we're awake now...

  if ((!target.threshold || target.type === MT_VILE) && source && source !== target && source.type !== MT_VILE) {
    // If not intent on another player, chase after this one.
    target.target = source;
    target.threshold = BASETHRESHOLD;
    if (target.state === target.info.spawnstate && target.info.seestate !== S_NULL) {
      setMobjState(target, target.info.seestate);
    }
  }
}

/** What a dead monster leaves behind (`P_KillMobj`'s drop list): the gun-toting humans drop their gun or ammo. */
const DROPS: Readonly<Record<string, string>> = {
  MT_WOLFSS: 'MT_CLIP',
  MT_POSSESSED: 'MT_CLIP',
  MT_SHOTGUY: 'MT_SHOTGUN',
  MT_CHAINGUY: 'MT_CHAINGUN',
};

/**
 * `target` dies, killed by `source` (null: a crusher, slime). Our
 * `P_KillMobj(source, target)` (p_inter.c).
 *
 * It stops being shootable or flying, falls (unless it's a lost soul, which
 * stays in the air), becomes a corpse a quarter of its height (so the living
 * can walk over it), and goes to its death state: the gibbed one
 * (`xdeathstate`) if it was hit so hard its health is below minus its
 * starting health. P_Random then takes 0–3 tics off the first death frame,
 * so a row of monsters killed together don't fall in lockstep. Last, a
 * zombie drops its weapon, marked MF_DROPPED (a crusher deletes those).
 *
 * A monster (MF_COUNTKILL) counts towards its killer's `killcount` if
 * that's a player. In single player every other monster death counts for
 * player 1 too, so letting them kill each other still gets you 100%.
 *
 * It's still solid: a body blocks the way until its death animation
 * reaches `A_Fall`.
 *
 * A player isn't solid from the start, is PST_DEAD from now on
 * (`deathThink`), and their weapon goes down.
 *
 * Not built: deathmatch frags. Vanilla also closes the automap here
 * (`AM_Stop`); the shell does that, since it owns which view is showing.
 */
export function killMobj(world: DamageWorld, target: Mobj, source: Mobj | null = null): void {
  target.flags &= ~(MF_SHOOTABLE | MF_FLOAT | MF_SKULLFLY);
  if (target.info.name !== 'MT_SKULL') target.flags &= ~MF_NOGRAVITY;
  target.flags |= MF_CORPSE | MF_DROPOFF;
  target.height >>= 2;

  if (target.flags & MF_COUNTKILL) {
    // Count all monster deaths, even those caused by other monsters.
    const credited = source?.player ?? (world.netgame ? null : world.players[0]);
    if (credited) credited.killcount++;
  }

  const { player } = target;
  if (player) {
    target.flags &= ~MF_SOLID;
    player.playerstate = PST_DEAD;
    dropWeapon(world, player);
  }

  if (target.health < -target.info.spawnhealth && target.info.xdeathstate !== S_NULL) {
    setMobjState(target, target.info.xdeathstate);
  } else {
    setMobjState(target, target.info.deathstate);
  }
  target.tics -= world.rng.pRandom() & 3;
  if (target.tics < 1) target.tics = 1;

  // Drop stuff. This determines the kind of object spawned during the death frame of a thing.
  const item = DROPS[target.info.name];
  if (!item) return;
  const mo = spawnMobj(world, target.x, target.y, ONFLOORZ, mobjinfo[mobjType(item)]!);
  mo.flags |= MF_DROPPED; // special versions of items
}
