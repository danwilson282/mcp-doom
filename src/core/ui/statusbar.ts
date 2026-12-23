// The status bar: the strip under the view with the player's numbers,
// weapons, keys and face. Our st_stuff.c and st_lib.c.
//
// Vanilla draws the empty bar into a spare screen, and each tic redraws only
// the widgets whose value changed, copying the bar back under them first.
// We draw all of it every frame: it's a few thousand pixels, and nothing
// has to be remembered.
import { ANG180, ANG45 } from '../math/angle';
import { pointToAngle2 } from '../math/pointToAngle';
import type { Framebuffer } from '../render/Framebuffer';
import { decodePatch, drawPatch, type Patch } from '../render/patch';
import { am_noammo, NUMAMMO, pw_invulnerability, weaponinfo } from '../sim/items';
import { CF_GODMODE, type Player } from '../sim/player';
import type { Wad } from '../wad/Wad';

/** The bar's height, and its first row: the view and the automap end just above it (`ST_HEIGHT`, `ST_Y`). */
export const ST_HEIGHT = 32;
export const ST_Y = 168;

// --- The face's pictures: where each kind is ---

/** Pain levels: how bloody the face is. */
const ST_NUMPAINFACES = 5;
/** Faces per pain level: three looking about, two turned, ouch, grin, rage. */
const ST_FACESTRIDE = 8;
const ST_TURNOFFSET = 3; // right; left is the next
const ST_OUCHOFFSET = 5;
const ST_EVILGRINOFFSET = 6;
const ST_RAMPAGEOFFSET = 7;
const ST_GODFACE = ST_NUMPAINFACES * ST_FACESTRIDE;
const ST_DEADFACE = ST_GODFACE + 1;

/** The lump of each face, by face index (the order `ST_loadGraphics` loads them in). */
export const FACE_LUMPS: readonly string[] = [
  ...Array.from({ length: ST_NUMPAINFACES }, (_, i) => [
    `STFST${i}0`, `STFST${i}1`, `STFST${i}2`, `STFTR${i}0`, `STFTL${i}0`, `STFOUCH${i}`, `STFEVL${i}`, `STFKILL${i}`,
  ]).flat(),
  'STFGOD0',
  'STFDEAD0',
];

// --- How long each look lasts, in tics ---

const ST_EVILGRINCOUNT = 2 * 35;
const ST_STRAIGHTFACECOUNT = 35 >> 1;
const ST_TURNCOUNT = 35;
/** How long fire is held before the face shows it. */
const ST_RAMPAGEDELAY = 2 * 35;
/** A change of health bigger than this is worth an "ouch". */
const ST_MUCHPAIN = 20;

/** The bar's pictures, from the WAD. */
export interface StatusBarGraphics {
  /** The empty bar (STBAR), and the panel for the weapon numbers (STARMS). */
  readonly sbar: Patch;
  readonly armsbg: Patch;
  /** The big digits 0–9 (STTNUM) and percent sign. */
  readonly tallnum: readonly Patch[];
  readonly tallpercent: Patch;
  /** The small yellow digits 0–9 (STYSNUM), and grey 2–7 (STGNUM) for weapons not owned. */
  readonly shortnum: readonly Patch[];
  readonly graynum: readonly Patch[];
  /** The key icons, by `it_*`. */
  readonly keys: readonly Patch[];
  /** The faces, in FACE_LUMPS's order. */
  readonly faces: readonly Patch[];
}

/** Loads the bar's pictures. Throws if the WAD lacks one (a PWAD often has none). Our `ST_loadGraphics`. */
export function loadStatusBar(wad: Wad): StatusBarGraphics {
  const patch = (name: string): Patch => decodePatch(wad.getLump(name));
  const numbered = (name: string, first: number, last: number): Patch[] =>
    Array.from({ length: last - first + 1 }, (_, i) => patch(`${name}${first + i}`));
  return {
    sbar: patch('STBAR'),
    armsbg: patch('STARMS'),
    tallnum: numbered('STTNUM', 0, 9),
    tallpercent: patch('STTPRCNT'),
    shortnum: numbered('STYSNUM', 0, 9),
    graynum: numbered('STGNUM', 2, 7),
    keys: numbered('STKEYS', 0, 5),
    faces: FACE_LUMPS.map(patch),
  };
}

/**
 * Draws a number that ends at x: the last digit first, then leftwards, at
 * most three digits. Our `STlib_drawNum` (st_lib.c), without its minus sign:
 * only a deathmatch's frags go below 0.
 */
export function drawNum(fb: Framebuffer, x: number, y: number, digits: readonly Patch[], value: number): void {
  let at = x;
  let num = value;
  for (let i = 0; i < 3 && (num || i === 0); i++) {
    at -= digits[0]!.width;
    drawPatch(fb, at, y, digits[num % 10]!);
    num = Math.trunc(num / 10);
  }
}

/** The first face of the set for this much health: 0 for 80 and up, then a set of eight lower for each fifth lost. Our `ST_calcPainOffset`. */
export function painOffset(health: number): number {
  return ST_FACESTRIDE * Math.trunc(((100 - Math.min(health, 100)) * ST_NUMPAINFACES) / 101);
}

/** The row of each ammo's small numbers, by `am_*`: bullets, shells, cells (at the bottom), rockets. */
const AMMO_Y = [173, 179, 191, 185];

/**
 * The bar's memory: only the face needs one, because a look lasts longer
 * than the tic that caused it. The numbers are read straight off the player.
 */
export class StatusBar {
  /** Which face shows: an index into FACE_LUMPS (`st_faceindex`). */
  faceindex = 0;
  /** Tics the face has left (`st_facecount`). */
  private facecount = 0;
  /** How important the reason for the face is: only a more important one interrupts it. */
  private priority = 0;
  /** Tics fire has to be held before the face shows it, or -1 while it isn't held. */
  private lastattackdown = -1;
  /** The player's health last tic (`st_oldhealth`). */
  private oldhealth = -1;
  /** The weapons owned when it last looked: a new one is worth a grin. */
  private oldweaponsowned: boolean[] = [];

  /**
   * The player gets a new body: a level starts, or starts again. Our
   * `ST_Start`. The weapons they arrive with aren't news. As in vanilla,
   * the timer and priority carry on.
   */
  start(player: Player): void {
    this.faceindex = 0;
    this.oldhealth = -1;
    this.oldweaponsowned = [...player.weaponowned];
  }

  /** One tic, with this tic's `M_Random` roll for where to glance. Our `ST_Ticker`. */
  ticker(player: Player, random: number): void {
    this.updateFace(player, random);
    this.oldhealth = player.health;
  }

  /**
   * Picks the face. The reasons are tried from the most important down, and
   * each only if nothing at least as important is showing, so a hit can't
   * cut a grin short. Our `ST_updateFaceWidget`.
   *
   * VANILLA QUIRK: the "ouch" face was meant for losing over 20 health at
   * once, but the subtraction is the wrong way round: it shows when you
   * *gain* over 20 while the screen is still red from a hit.
   */
  private updateFace(player: Player, random: number): void {
    const pain = painOffset(player.health);
    const show = (priority: number, faceindex: number, facecount: number): void => {
      this.priority = priority;
      this.faceindex = faceindex;
      this.facecount = facecount;
    };
    const ouch = player.health - this.oldhealth > ST_MUCHPAIN;

    if (this.priority < 10 && !player.health) show(9, ST_DEADFACE, 1);

    if (this.priority < 9 && player.bonuscount) {
      // Picking up a weapon?
      const news = player.weaponowned.some((owned, i) => owned !== this.oldweaponsowned[i]);
      this.oldweaponsowned = [...player.weaponowned];
      if (news) show(8, pain + ST_EVILGRINOFFSET, ST_EVILGRINCOUNT);
    }

    if (this.priority < 8 && player.damagecount && player.attacker && player.attacker !== player.mo) {
      // Being attacked.
      show(7, pain + (ouch ? ST_OUCHOFFSET : towards(player, player.attacker)), ST_TURNCOUNT);
    }

    if (this.priority < 7 && player.damagecount) {
      // Getting hurt because of your own damn stupidity.
      if (ouch) show(7, pain + ST_OUCHOFFSET, ST_TURNCOUNT);
      else show(6, pain + ST_RAMPAGEOFFSET, ST_TURNCOUNT);
    }

    if (this.priority < 6) {
      // Rapid firing.
      if (!player.attackdown) this.lastattackdown = -1;
      else if (this.lastattackdown === -1) this.lastattackdown = ST_RAMPAGEDELAY;
      else if (!--this.lastattackdown) {
        show(5, pain + ST_RAMPAGEOFFSET, 1);
        this.lastattackdown = 1;
      }
    }

    if (this.priority < 5 && (player.cheats & CF_GODMODE || player.powers[pw_invulnerability])) show(4, ST_GODFACE, 1);

    // Look left or look right if the facecount has timed out.
    if (!this.facecount) show(0, pain + (random % 3), ST_STRAIGHTFACECOUNT);
    this.facecount--;
  }

  /**
   * Draws the whole bar: the empty one, then each widget over it. Our
   * `ST_Drawer`. Not built: a deathmatch's frag count and coloured face
   * backgrounds.
   */
  drawer(fb: Framebuffer, gfx: StatusBarGraphics, player: Player): void {
    drawPatch(fb, 0, ST_Y, gfx.sbar);

    // The big numbers. A weapon with no ammo shows none.
    const { ammo } = weaponinfo[player.readyweapon]!;
    if (ammo !== am_noammo) drawNum(fb, 44, 171, gfx.tallnum, player.ammo[ammo]!);
    drawPatch(fb, 90, 171, gfx.tallpercent);
    drawNum(fb, 90, 171, gfx.tallnum, player.health);
    drawPatch(fb, 221, 171, gfx.tallpercent);
    drawNum(fb, 221, 171, gfx.tallnum, player.armorpoints);

    // The small ones: each ammo, and the most you can carry.
    for (let i = 0; i < NUMAMMO; i++) {
      drawNum(fb, 288, AMMO_Y[i]!, gfx.shortnum, player.ammo[i]!);
      drawNum(fb, 314, AMMO_Y[i]!, gfx.shortnum, player.maxammo[i]!);
    }

    // The weapons on keys 2 to 7, which are `wp_*` 1 to 6.
    // VANILLA QUIRK: the super shotgun is on key 3 but isn't looked at, so
    // with only that one the 3 stays grey.
    drawPatch(fb, 104, ST_Y, gfx.armsbg);
    for (let i = 0; i < 6; i++) {
      const digit = player.weaponowned[i + 1] ? gfx.shortnum[i + 2]! : gfx.graynum[i]!;
      drawPatch(fb, 111 + (i % 3) * 12, 172 + Math.trunc(i / 3) * 10, digit);
    }

    // A box per key colour; the skull hides the card.
    for (let i = 0; i < 3; i++) {
      const key = player.cards[i + 3] ? i + 3 : player.cards[i] ? i : -1;
      if (key >= 0) drawPatch(fb, 239, 171 + 10 * i, gfx.keys[key]!);
    }

    drawPatch(fb, 143, ST_Y, gfx.faces[this.faceindex]!);
  }
}

/**
 * Which way the face turns to look at `attacker`: ahead (within 45°) it rages instead.
 *
 * VANILLA QUIRK: the difference isn't wrapped round the circle. Facing 0°
 * with the attacker at 350°, it's 350, not 10, so the face turns, not rages.
 */
function towards({ mo }: Player, attacker: Player['mo']): number {
  const badguyangle = pointToAngle2(mo.x, mo.y, attacker.x, attacker.y);
  const clockwise = badguyangle <= mo.angle;
  const diffang = clockwise ? mo.angle - badguyangle : badguyangle - mo.angle;
  if (diffang < ANG45) return ST_RAMPAGEOFFSET;
  const right = clockwise ? diffang <= ANG180 : diffang > ANG180;
  return right ? ST_TURNOFFSET : ST_TURNOFFSET + 1;
}
