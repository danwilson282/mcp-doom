// TEMPORARY (Lesson 30): map things drawn as their first picture, standing
// still. Lesson 35 replaces this with real mobjs spawned by P_SpawnMapThing,
// and Lesson 36 with the full `mobjinfo` and `states` tables, which this
// list is a sliver of.
//
// The table below is derived from linuxdoom-1.10 info.c: for each `mobjinfo`
// entry with a `doomednum`, its spawn state's sprite and frame, and its
// height if it hangs from the ceiling.
// Copyright (C) 1993-1996 by id Software, Inc. Released by id under the
// GNU General Public License in 1999 (github.com/id-Software/DOOM).
import type { Level } from '../map/Level';
import type { Sector } from '../map/types';
import { ANG45 } from '../math/angle';
import { FRACUNIT } from '../math/fixed';
import { pointInSubsector } from '../render/bsp';
import { FF_FULLBRIGHT, type SpriteThing, type ThingLists } from '../render/sprites';
import { sprnames } from './info';

/** How a thing type looks when it spawns. */
export interface SpawnSprite {
  /** Its sprite's number in `sprnames`. */
  readonly sprite: number;
  /** The frame number, with `FF_FULLBRIGHT` if it glows. */
  readonly frame: number;
  /** Its height (fixed) if it hangs from the ceiling (`MF_SPAWNCEILING`), else 0. */
  readonly hang: number;
}

const BRIGHT = true;
type Row = readonly [doomednum: number, sprite: string, frame: string, bright?: boolean, hang?: number];
/** A thing that hangs from the ceiling, `height` map units tall. */
const hang = (doomednum: number, sprite: string, frame: string, height: number): Row => [doomednum, sprite, frame, false, height];

/**
 * Every placeable thing type (`doomednum`) that can be seen, by its
 * `mobjinfo` name. Left out: player starts (1–4) and deathmatch starts (11),
 * which spawn no thing of their own, and the `MF_NOSECTOR` types (teleport
 * destinations 14, and Doom 2's boss-brain targets 87 and spawner 89), which
 * are never linked into a sector, so never drawn.
 */
const ROWS: readonly Row[] = [
  [5, 'BKEY', 'A'], // MT_MISC4
  [6, 'YKEY', 'A'], // MT_MISC6
  [7, 'SPID', 'A'], // MT_SPIDER
  [8, 'BPAK', 'A'], // MT_MISC24
  [9, 'SPOS', 'A'], // MT_SHOTGUY
  [10, 'PLAY', 'W'], // MT_MISC68
  [12, 'PLAY', 'W'], // MT_MISC69
  [13, 'RKEY', 'A'], // MT_MISC5
  [15, 'PLAY', 'N'], // MT_MISC62
  [16, 'CYBR', 'A'], // MT_CYBORG
  [17, 'CELP', 'A'], // MT_MISC21
  [18, 'POSS', 'L'], // MT_MISC63
  [19, 'SPOS', 'L'], // MT_MISC67
  [20, 'TROO', 'M'], // MT_MISC66
  [21, 'SARG', 'N'], // MT_MISC64
  [22, 'HEAD', 'L'], // MT_MISC61
  [23, 'SKUL', 'K'], // MT_MISC65
  [24, 'POL5', 'A'], // MT_MISC71
  [25, 'POL1', 'A'], // MT_MISC74
  [26, 'POL6', 'A'], // MT_MISC75
  [27, 'POL4', 'A'], // MT_MISC72
  [28, 'POL2', 'A'], // MT_MISC70
  [29, 'POL3', 'A', BRIGHT], // MT_MISC73
  [30, 'COL1', 'A'], // MT_MISC32
  [31, 'COL2', 'A'], // MT_MISC33
  [32, 'COL3', 'A'], // MT_MISC34
  [33, 'COL4', 'A'], // MT_MISC35
  [34, 'CAND', 'A', BRIGHT], // MT_MISC49
  [35, 'CBRA', 'A', BRIGHT], // MT_MISC50
  [36, 'COL5', 'A'], // MT_MISC37
  [37, 'COL6', 'A'], // MT_MISC36
  [38, 'RSKU', 'A'], // MT_MISC8
  [39, 'YSKU', 'A'], // MT_MISC7
  [40, 'BSKU', 'A'], // MT_MISC9
  [41, 'CEYE', 'A', BRIGHT], // MT_MISC38
  [42, 'FSKU', 'A', BRIGHT], // MT_MISC39
  [43, 'TRE1', 'A'], // MT_MISC40
  [44, 'TBLU', 'A', BRIGHT], // MT_MISC41
  [45, 'TGRN', 'A', BRIGHT], // MT_MISC42
  [46, 'TRED', 'A', BRIGHT], // MT_MISC43
  [47, 'SMIT', 'A'], // MT_MISC47
  [48, 'ELEC', 'A'], // MT_MISC48
  hang(49, 'GOR1', 'A', 68), // MT_MISC51
  hang(50, 'GOR2', 'A', 84), // MT_MISC52
  hang(51, 'GOR3', 'A', 84), // MT_MISC53
  hang(52, 'GOR4', 'A', 68), // MT_MISC54
  hang(53, 'GOR5', 'A', 52), // MT_MISC55
  [54, 'TRE2', 'A'], // MT_MISC76
  [55, 'SMBT', 'A', BRIGHT], // MT_MISC44
  [56, 'SMGT', 'A', BRIGHT], // MT_MISC45
  [57, 'SMRT', 'A', BRIGHT], // MT_MISC46
  [58, 'SARG', 'A'], // MT_SHADOWS
  hang(59, 'GOR2', 'A', 84), // MT_MISC56
  hang(60, 'GOR4', 'A', 68), // MT_MISC57
  hang(61, 'GOR3', 'A', 52), // MT_MISC58
  hang(62, 'GOR5', 'A', 52), // MT_MISC59
  hang(63, 'GOR1', 'A', 68), // MT_MISC60
  [64, 'VILE', 'A'], // MT_VILE
  [65, 'CPOS', 'A'], // MT_CHAINGUY
  [66, 'SKEL', 'A'], // MT_UNDEAD
  [67, 'FATT', 'A'], // MT_FATSO
  [68, 'BSPI', 'A'], // MT_BABY
  [69, 'BOS2', 'A'], // MT_KNIGHT
  [70, 'FCAN', 'A', BRIGHT], // MT_MISC77
  [71, 'PAIN', 'A'], // MT_PAIN
  hang(72, 'KEEN', 'A', 72), // MT_KEEN
  hang(73, 'HDB1', 'A', 88), // MT_MISC78
  hang(74, 'HDB2', 'A', 88), // MT_MISC79
  hang(75, 'HDB3', 'A', 64), // MT_MISC80
  hang(76, 'HDB4', 'A', 64), // MT_MISC81
  hang(77, 'HDB5', 'A', 64), // MT_MISC82
  hang(78, 'HDB6', 'A', 64), // MT_MISC83
  [79, 'POB1', 'A'], // MT_MISC84
  [80, 'POB2', 'A'], // MT_MISC85
  [81, 'BRS1', 'A'], // MT_MISC86
  [82, 'SGN2', 'A'], // MT_SUPERSHOTGUN
  [83, 'MEGA', 'A', BRIGHT], // MT_MEGA
  [84, 'SSWV', 'A'], // MT_WOLFSS
  [85, 'TLMP', 'A', BRIGHT], // MT_MISC29
  [86, 'TLP2', 'A', BRIGHT], // MT_MISC30
  [88, 'BBRN', 'A'], // MT_BOSSBRAIN
  [2001, 'SHOT', 'A'], // MT_SHOTGUN
  [2002, 'MGUN', 'A'], // MT_CHAINGUN
  [2003, 'LAUN', 'A'], // MT_MISC27
  [2004, 'PLAS', 'A'], // MT_MISC28
  [2005, 'CSAW', 'A'], // MT_MISC26
  [2006, 'BFUG', 'A'], // MT_MISC25
  [2007, 'CLIP', 'A'], // MT_CLIP
  [2008, 'SHEL', 'A'], // MT_MISC22
  [2010, 'ROCK', 'A'], // MT_MISC18
  [2011, 'STIM', 'A'], // MT_MISC10
  [2012, 'MEDI', 'A'], // MT_MISC11
  [2013, 'SOUL', 'A', BRIGHT], // MT_MISC12
  [2014, 'BON1', 'A'], // MT_MISC2
  [2015, 'BON2', 'A'], // MT_MISC3
  [2018, 'ARM1', 'A'], // MT_MISC0
  [2019, 'ARM2', 'A'], // MT_MISC1
  [2022, 'PINV', 'A', BRIGHT], // MT_INV
  [2023, 'PSTR', 'A', BRIGHT], // MT_MISC13
  [2024, 'PINS', 'A', BRIGHT], // MT_INS
  [2025, 'SUIT', 'A', BRIGHT], // MT_MISC14
  [2026, 'PMAP', 'A', BRIGHT], // MT_MISC15
  [2028, 'COLU', 'A', BRIGHT], // MT_MISC31
  [2035, 'BAR1', 'A'], // MT_BARREL
  [2045, 'PVIS', 'A', BRIGHT], // MT_MISC16
  [2046, 'BROK', 'A'], // MT_MISC19
  [2047, 'CELL', 'A'], // MT_MISC20
  [2048, 'AMMO', 'A'], // MT_MISC17
  [2049, 'SBOX', 'A'], // MT_MISC23
  [3001, 'TROO', 'A'], // MT_TROOP
  [3002, 'SARG', 'A'], // MT_SERGEANT
  [3003, 'BOSS', 'A'], // MT_BRUISER
  [3004, 'POSS', 'A'], // MT_POSSESSED
  [3005, 'HEAD', 'A'], // MT_HEAD
  [3006, 'SKUL', 'A', BRIGHT], // MT_SKULL
];

/** `doomednum` → how it looks when it spawns. */
export const SPAWN_SPRITES: ReadonlyMap<number, SpawnSprite> = new Map(
  ROWS.map(([doomednum, sprite, frame, bright = false, height = 0]) => [
    doomednum,
    {
      sprite: sprnames.indexOf(sprite),
      frame: (frame.charCodeAt(0) - 'A'.charCodeAt(0)) | (bright ? FF_FULLBRIGHT : 0),
      hang: height * FRACUNIT,
    },
  ]),
);

/**
 * Types with no picture to draw: player and deathmatch starts (vanilla
 * spawns no thing for them here) and the `MF_NOSECTOR` types.
 */
const UNSEEN = new Set([1, 2, 3, 4, 11, 14, 87, 89]);

/**
 * Every map thing with a picture, as a still `SpriteThing` in its sector's
 * list: the slice of `P_SpawnMapThing` and `P_SpawnMobj` (p_mobj.c) and
 * `P_SetThingPosition` (p_maputl.c) the renderer needs. No skill or
 * multiplayer filtering yet (Lesson 35): every thing in the map appears.
 */
export function spawnStaticThings(level: Pick<Level, 'things' | 'nodes' | 'subsectors'>): ThingLists {
  const lists = new Map<Sector, SpriteThing[]>();
  for (const mt of level.things) {
    if (UNSEEN.has(mt.type)) continue;
    const info = SPAWN_SPRITES.get(mt.type);
    if (!info) throw new Error(`P_SpawnMapThing: Unknown type ${mt.type} at (${mt.x}, ${mt.y})`);
    const x = mt.x * FRACUNIT;
    const y = mt.y * FRACUNIT;
    const sector = pointInSubsector(level, x, y).sector;
    const thing: SpriteThing = {
      x,
      y,
      // On the floor, or hanging its height below the ceiling.
      z: info.hang ? sector.ceilingheight - info.hang : sector.floorheight,
      // VANILLA QUIRK: whole multiples of 45° only, rounded down, whatever
      // the editor saved: a thing at 100° faces 90°.
      angle: Math.imul(ANG45, Math.trunc(mt.angle / 45)) >>> 0,
      sprite: info.sprite,
      frame: info.frame,
    };
    // P_SetThingPosition links the new thing at the front of its sector's list.
    const list = lists.get(sector);
    if (list) list.unshift(thing);
    else lists.set(sector, [thing]);
  }
  return lists;
}
