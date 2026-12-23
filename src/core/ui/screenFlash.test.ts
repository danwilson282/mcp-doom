import { describe, expect, it } from '@jest/globals';
import { pw_ironfeet, pw_strength } from '../sim/items';
import { RADIATIONPAL, STARTBONUSPALS } from '../render/palette';
import { playerPalette } from './screenFlash';

/** A player's flash and power-up counters: no power-ups unless given. */
const flash = (bonuscount: number, powers: Partial<Record<number, number>> = {}, damagecount = 0) => ({
  bonuscount,
  damagecount,
  powers: Array.from({ length: 6 }, (_, p) => powers[p] ?? 0),
});

describe('playerPalette (ST_doPaletteStuff): which of PLAYPAL’s palettes the screen shows', () => {
  it('is palette 0 with no flash', () => {
    expect(playerPalette(flash(0))).toBe(0);
  });

  it.each([
    // [bonuscount, palette]: (bonuscount + 7) >> 3 steps into the four bonus palettes
    [1, 10],
    [6, 10], // one pickup
    [8, 10],
    [9, 11],
    [12, 11], // two at once
    [16, 11],
    [17, 12],
    [24, 12],
    [25, 12], // 4 steps in, capped at 3: palette 12 is the brightest gold
    [100, 12],
  ])('bonuscount %i shows palette %i', (bonuscount, palette) => {
    expect(playerPalette(flash(bonuscount))).toBe(palette);
  });

  it('never shows the first bonus palette (9): any flash at all rounds up to the second', () => {
    const shown = new Set(Array.from({ length: 200 }, (_, n) => playerPalette(flash(n))));
    expect(shown.has(STARTBONUSPALS)).toBe(false);
  });
});

describe('playerPalette: berserk’s red fade', () => {
  it.each([
    // [berserk counter, palette]: 12 - (counter >> 6), as if that many tics of damage, into the red palettes 1–8
    [1, 3], // just picked up: 12 → (12 + 7) >> 3 = 2 steps in
    [255, 3],
    [256, 2], // 8 left: 1 step in
    [767, 2],
    [768, 0], // 0 left: faded away (about 22 seconds)
    [5000, 0], // and it keeps counting, for ever, harmlessly
  ])('berserk at %i shows palette %i', (strength, palette) => {
    expect(playerPalette(flash(0, { [pw_strength]: strength }))).toBe(palette);
  });

  it('red beats the gold flash while it lasts', () => {
    expect(playerPalette(flash(6, { [pw_strength]: 1 }))).toBe(3);
    expect(playerPalette(flash(6, { [pw_strength]: 768 }))).toBe(10);
  });
});

describe('playerPalette: the radiation suit’s green', () => {
  it('is the radiation palette while the suit lasts, under the gold flash', () => {
    expect(playerPalette(flash(0, { [pw_ironfeet]: 2100 }))).toBe(RADIATIONPAL);
    expect(playerPalette(flash(6, { [pw_ironfeet]: 2100 }))).toBe(10);
  });

  it('flickers in its last 128 tics: green only while bit 3 (8) of the counter is set', () => {
    const tics = [129, 128, 127, 120, 119, 112, 111, 104, 8, 7, 1];
    expect(tics.map((left) => playerPalette(flash(0, { [pw_ironfeet]: left })))).toEqual([13, 0, 13, 13, 0, 0, 13, 13, 13, 0, 0]);
  });
});

describe('playerPalette: the red flash when hurt (damagecount)', () => {
  it.each([
    // (damagecount + 7) >> 3 steps into the eight red palettes, 1–8
    [1, 2],
    [8, 2],
    [9, 3],
    [40, 6],
    [56, 8],
    [100, 8], // the reddest
  ])('damagecount %i shows palette %i', (damagecount, palette) => {
    expect(playerPalette(flash(0, {}, damagecount))).toBe(palette);
  });

  it('beats the gold flash and the suit; against berserk’s fade, the redder wins', () => {
    expect(playerPalette(flash(24, { [pw_ironfeet]: 2100 }, 1))).toBe(2);
    expect(playerPalette(flash(0, { [pw_strength]: 1 }, 1))).toBe(3); // berserk counts as 12
    expect(playerPalette(flash(0, { [pw_strength]: 1 }, 50))).toBe(8);
  });
});
