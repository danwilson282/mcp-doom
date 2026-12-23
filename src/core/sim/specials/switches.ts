// Switch textures: a switch is a wall texture with an "on" partner, and
// using it swaps the two. Buttons swap back a second later. Our p_switch.c
// (alphSwitchList, P_InitSwitchList, P_ChangeSwitchTexture, P_StartButton)
// and the button part of P_UpdateSpecials (p_spec.c).
//
// SWITCH_LIST is alphSwitchList from linuxdoom-1.10 p_switch.c,
// Copyright (C) 1993-1996 id Software, Inc., GPL-2.0 (see LICENSE).
import { type SoundOrigin, startSound } from '../../audio/sounds';
import type { Line, Side } from '../../map/types';
import type { World } from '../spawn';

/**
 * Every switch, as (off, on, game): game 1 is shareware Doom (episode 1),
 * 2 registered Doom (episodes 2 and 3), 3 Doom II. `alphSwitchList`
 * (p_switch.c), in its order, which matters (see `changeSwitchTexture`).
 *
 * Vanilla's `P_InitSwitchList` keeps the pairs for the game being played
 * and turns them into texture numbers, quitting if one is missing. We
 * match by name and keep them all: a pair from another game can't be on
 * any wall of a WAD vanilla would load, so it never matches.
 */
export const SWITCH_LIST: readonly (readonly [off: string, on: string, game: 1 | 2 | 3])[] = [
  // Doom shareware episode 1 switches
  ['SW1BRCOM', 'SW2BRCOM', 1],
  ['SW1BRN1', 'SW2BRN1', 1],
  ['SW1BRN2', 'SW2BRN2', 1],
  ['SW1BRNGN', 'SW2BRNGN', 1],
  ['SW1BROWN', 'SW2BROWN', 1],
  ['SW1COMM', 'SW2COMM', 1],
  ['SW1COMP', 'SW2COMP', 1],
  ['SW1DIRT', 'SW2DIRT', 1],
  ['SW1EXIT', 'SW2EXIT', 1],
  ['SW1GRAY', 'SW2GRAY', 1],
  ['SW1GRAY1', 'SW2GRAY1', 1],
  ['SW1METAL', 'SW2METAL', 1],
  ['SW1PIPE', 'SW2PIPE', 1],
  ['SW1SLAD', 'SW2SLAD', 1],
  ['SW1STARG', 'SW2STARG', 1],
  ['SW1STON1', 'SW2STON1', 1],
  ['SW1STON2', 'SW2STON2', 1],
  ['SW1STONE', 'SW2STONE', 1],
  ['SW1STRTN', 'SW2STRTN', 1],
  // Doom registered episodes 2&3 switches
  ['SW1BLUE', 'SW2BLUE', 2],
  ['SW1CMT', 'SW2CMT', 2],
  ['SW1GARG', 'SW2GARG', 2],
  ['SW1GSTON', 'SW2GSTON', 2],
  ['SW1HOT', 'SW2HOT', 2],
  ['SW1LION', 'SW2LION', 2],
  ['SW1SATYR', 'SW2SATYR', 2],
  ['SW1SKIN', 'SW2SKIN', 2],
  ['SW1VINE', 'SW2VINE', 2],
  ['SW1WOOD', 'SW2WOOD', 2],
  // Doom II switches
  ['SW1PANEL', 'SW2PANEL', 3],
  ['SW1ROCK', 'SW2ROCK', 3],
  ['SW1MET2', 'SW2MET2', 3],
  ['SW1WDMET', 'SW2WDMET', 3],
  ['SW1BRIK', 'SW2BRIK', 3],
  ['SW1MOD1', 'SW2MOD1', 3],
  ['SW1ZIM', 'SW2ZIM', 3],
  ['SW1STON6', 'SW2STON6', 3],
  ['SW1TEK', 'SW2TEK', 3],
  ['SW1MARB', 'SW2MARB', 3],
  ['SW1SKULL', 'SW2SKULL', 3],
];

/**
 * Vanilla's `switchlist`: the pairs flattened, off then on, so a texture's
 * partner is the one at its index XOR 1.
 */
const switchlist: readonly string[] = SWITCH_LIST.flatMap(([off, on]) => [off, on]);

/** How many buttons can be lit at once (p_spec.h). */
export const MAXBUTTONS = 16;
/** How long a button stays lit, in tics (p_spec.h): 1 second. */
export const BUTTONTIME = 35;

/** The line special of an exit switch. */
const EXIT_SWITCH = 11;

/**
 * VANILLA QUIRK: where a button clicks as it pops back out. Vanilla passes
 * the address of the button's `soundorg` pointer instead of the pointer, so
 * the game reads its position out of the next button's fields: tiny
 * numbers, which as fixed point are the map's (0, 0).
 */
const POP_ORIGIN: SoundOrigin = { x: 0, y: 0 };

/** Which part of a side a button's texture is on (`bwhere_e`). */
export type ButtonWhere = 'top' | 'middle' | 'bottom';

/** One slot of the button list (`button_t`): a free slot has `btimer` 0. */
export interface Button {
  line: Line | null;
  where: ButtonWhere;
  /** The texture to put back. */
  btexture: string;
  /** Tics until it's put back. */
  btimer: number;
}

/** A free button slot. */
export const emptyButton = (): Button => ({ line: null, where: 'top', btexture: '-', btimer: 0 });

/** What switches need from the world: the level's sides, and the button list. */
export type SwitchWorld = Pick<World, 'level' | 'buttonlist' | 'sounds'>;

const PART: Record<ButtonWhere, keyof Pick<Side, 'toptexture' | 'midtexture' | 'bottomtexture'>> = {
  top: 'toptexture',
  middle: 'midtexture',
  bottom: 'bottomtexture',
};

/**
 * A switch on `line` worked: flips its front side's switch texture to its
 * partner and, for a button (`useAgain`), lights it to flip back in
 * BUTTONTIME tics. A once-only switch loses its special first, whether or
 * not any texture changes. Our `P_ChangeSwitchTexture` (p_switch.c).
 *
 * VANILLA QUIRK: the loop is over the switch list, checking top, middle
 * and bottom against each entry in turn, so a side with two switch
 * textures flips the one earlier in the *list*, not the top one.
 *
 * VANILLA QUIRK: the exit switch has its own sound (`swtchx`), chosen by
 * `line->special == 11`. But that's checked after a once-only switch has
 * cleared it, and exits are once-only, so it never plays.
 *
 * VANILLA QUIRK: the click comes from the first *lit button's* room, not
 * this switch's (`buttonlist->soundorg`, where `[i]` was surely meant). With
 * none lit there's no origin, so you hear it at full volume: the usual case,
 * and why it was never noticed.
 */
export function changeSwitchTexture(world: SwitchWorld, line: Line, useAgain: boolean): void {
  if (!useAgain) line.special = 0;
  const sfx = line.special === EXIT_SWITCH ? 'swtchx' : 'swtchn';
  const side = world.level.sides[line.sidenum[0]]!;
  for (let i = 0; i < switchlist.length; i++) {
    for (const where of ['top', 'middle', 'bottom'] as const) {
      if (switchlist[i] !== side[PART[where]]) continue;
      startSound(world, world.buttonlist[0]?.line?.frontsector.soundorg ?? null, sfx);
      side[PART[where]] = switchlist[i ^ 1]!;
      if (useAgain) startButton(world, line, where, switchlist[i]!, BUTTONTIME);
      return;
    }
  }
}

/**
 * Lights a button: `texture` goes back on `line`'s `where` in `time` tics.
 * A button that's already lit is left alone. Our `P_StartButton`
 * (p_switch.c), with its fatal error when all MAXBUTTONS slots are taken.
 */
function startButton(world: SwitchWorld, line: Line, where: ButtonWhere, texture: string, time: number): void {
  const { buttonlist } = world;
  // See if button is already pressed.
  if (buttonlist.some((b) => b.btimer && b.line === line)) return;
  const slot = buttonlist.find((b) => !b.btimer);
  if (!slot) throw new Error('P_StartButton: no button slots left!');
  Object.assign(slot, { line, where, btexture: texture, btimer: time });
}

/**
 * One tic of the lit buttons: each counts down, and at 0 puts its texture
 * back and frees its slot. The "DO BUTTONS" loop of `P_UpdateSpecials`
 * (p_spec.c), which `P_Ticker` runs after the thinkers, as the last part
 * of `updateSpecials` (specials.ts).
 */
export function updateButtons(world: SwitchWorld): void {
  for (const button of world.buttonlist) {
    if (!button.btimer || --button.btimer) continue;
    world.level.sides[button.line!.sidenum[0]]![PART[button.where]] = button.btexture;
    startSound(world, POP_ORIGIN, 'swtchn');
    Object.assign(button, emptyButton());
  }
}
