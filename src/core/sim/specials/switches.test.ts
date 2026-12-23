import { describe, expect, it } from '@jest/globals';
import { DOOR_LINE, doorMap } from '../../../../test/helpers/doorMap';
import { mapLumps } from '../../../../test/helpers/mapBuilder';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import type { Line, Side } from '../../map/types';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { newWorld, type World } from '../spawn';
import { BUTTONTIME, changeSwitchTexture, MAXBUTTONS, SWITCH_LIST, updateButtons } from './switches';

/** The door map, its west wall (line 7) dressed as a switch: front side textures as given. */
function switchWorld(textures: Partial<Pick<Side, 'toptexture' | 'midtexture' | 'bottomtexture'>>): {
  world: World;
  line: Line;
  side: Side;
} {
  const world = newWorld(loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', doorMap()))), 'MAP01'), sk_medium, new Random());
  const line = world.level.lines[DOOR_LINE.westWall]!;
  line.special = 103;
  const side = world.level.sides[line.sidenum[0]]!;
  Object.assign(side, { toptexture: '-', midtexture: '-', bottomtexture: '-' }, textures);
  return { world, line, side };
}

const textures = (side: Side) => [side.toptexture, side.midtexture, side.bottomtexture];
const lit = (world: World) => world.buttonlist.filter((b) => b.btimer);

describe('SWITCH_LIST (alphSwitchList)', () => {
  it('pairs every SW1 texture with its SW2, for all three games', () => {
    expect(SWITCH_LIST).toHaveLength(40);
    for (const [off, on] of SWITCH_LIST) expect(on).toBe(off.replace(/^SW1/, 'SW2'));
    expect(SWITCH_LIST.filter(([, , episode]) => episode === 3)).toHaveLength(11); // Doom II's
  });
});

describe('changeSwitchTexture (P_ChangeSwitchTexture)', () => {
  it('flips a switch from off to on, and on to off', () => {
    const { world, line, side } = switchWorld({ midtexture: 'SW1COMP' });
    changeSwitchTexture(world, line, false);
    expect(side.midtexture).toBe('SW2COMP');
    line.special = 103;
    changeSwitchTexture(world, line, false);
    expect(side.midtexture).toBe('SW1COMP');
  });

  it('works on whichever part of the side shows the switch', () => {
    for (const part of ['toptexture', 'midtexture', 'bottomtexture'] as const) {
      const { world, line, side } = switchWorld({ toptexture: 'STARTAN3', midtexture: 'STARTAN3', bottomtexture: 'STARTAN3', [part]: 'SW1BRN1' });
      changeSwitchTexture(world, line, false);
      expect(side[part]).toBe('SW2BRN1');
    }
  });

  it('a once-only switch loses its special, even if no part of it is a switch texture', () => {
    const { world, line, side } = switchWorld({ midtexture: 'STARTAN3' });
    changeSwitchTexture(world, line, false);
    expect(line.special).toBe(0);
    expect(textures(side)).toEqual(['-', 'STARTAN3', '-']);
  });

  it('VANILLA QUIRK: the switch list’s order picks the part, not top-middle-bottom', () => {
    // SW1BRN1 comes before SW1COMP in the list, so the bottom flips and the top doesn't.
    const { world, line, side } = switchWorld({ toptexture: 'SW1COMP', bottomtexture: 'SW1BRN1' });
    changeSwitchTexture(world, line, false);
    expect(textures(side)).toEqual(['SW1COMP', '-', 'SW2BRN1']);
  });

  it('only the front side changes', () => {
    const { world } = switchWorld({});
    const twoSided = world.level.lines[DOOR_LINE.westFace]!;
    const back = world.level.sides[twoSided.sidenum[1]]!;
    back.midtexture = 'SW1COMP';
    changeSwitchTexture(world, twoSided, false);
    expect(back.midtexture).toBe('SW1COMP');
  });
});

describe('buttons (P_StartButton, P_UpdateSpecials)', () => {
  it('a button keeps its special and flips back after BUTTONTIME (35) tics', () => {
    const { world, line, side } = switchWorld({ bottomtexture: 'SW1COMP' });
    changeSwitchTexture(world, line, true);
    expect(line.special).toBe(103);
    expect(side.bottomtexture).toBe('SW2COMP');
    expect(lit(world)).toEqual([{ line, where: 'bottom', btexture: 'SW1COMP', btimer: BUTTONTIME }]);
    for (let tic = 1; tic < BUTTONTIME; tic++) updateButtons(world);
    expect(side.bottomtexture).toBe('SW2COMP');
    updateButtons(world);
    expect(side.bottomtexture).toBe('SW1COMP');
    expect(lit(world)).toEqual([]);
  });

  it('a lit button pressed again takes no second slot: it flips, then the timer puts back the first texture', () => {
    const { world, line, side } = switchWorld({ midtexture: 'SW1COMP' });
    changeSwitchTexture(world, line, true);
    for (let tic = 0; tic < 10; tic++) updateButtons(world);
    changeSwitchTexture(world, line, true); // SW2COMP → SW1COMP; already lit, so no new timer
    expect(side.midtexture).toBe('SW1COMP');
    expect(lit(world)).toHaveLength(1);
    for (let tic = 0; tic < BUTTONTIME - 10; tic++) updateButtons(world);
    expect(side.midtexture).toBe('SW1COMP');
    expect(lit(world)).toEqual([]);
  });

  it(`has ${MAXBUTTONS} slots: one more is vanilla’s fatal error`, () => {
    const { world } = switchWorld({});
    // 17 switch lines, each with a side of its own.
    const lines = Array.from({ length: MAXBUTTONS + 1 }, (): Line => {
      const sidenum = world.level.sides.push({ ...world.level.sides[0]!, midtexture: 'SW1COMP' }) - 1;
      return { ...world.level.lines[DOOR_LINE.westWall]!, sidenum: [sidenum, -1] };
    });
    for (const line of lines.slice(0, MAXBUTTONS)) changeSwitchTexture(world, line, true);
    expect(lit(world)).toHaveLength(MAXBUTTONS);
    expect(() => changeSwitchTexture(world, lines[MAXBUTTONS]!, true)).toThrow('P_StartButton: no button slots left!');
  });
});

describe('the switches’ sounds', () => {
  const heard = (world: World) => world.sounds.splice(0);

  it('VANILLA QUIRK: a switch clicks from the first lit button, or in your head if none is', () => {
    const { world, line } = switchWorld({ midtexture: 'SW1COMP' });
    changeSwitchTexture(world, line, true);
    expect(heard(world)).toEqual([{ sfx: 'swtchn', origin: null }]);
    const other = world.level.lines[DOOR_LINE.westFace]!;
    world.level.sides[other.sidenum[0]]!.midtexture = 'SW1COMP';
    changeSwitchTexture(world, other, true);
    expect(heard(world)[0]!.origin).toBe(line.frontsector.soundorg); // the first switch's room
  });

  it('VANILLA QUIRK: the exit switch’s own sound only plays if the line keeps its special, which none does', () => {
    const { world, line, side } = switchWorld({ midtexture: 'SW1COMP' });
    line.special = 11;
    changeSwitchTexture(world, line, false); // how exits are used
    expect(heard(world).map(({ sfx }) => sfx)).toEqual(['swtchn']);
    line.special = 11;
    side.midtexture = 'SW1COMP';
    changeSwitchTexture(world, line, true);
    expect(heard(world).map(({ sfx }) => sfx)).toEqual(['swtchx']);
  });

  it('a wall with no switch texture works in silence', () => {
    const { world, line } = switchWorld({ midtexture: 'STONE' });
    changeSwitchTexture(world, line, true);
    expect(heard(world)).toEqual([]);
  });

  it('VANILLA QUIRK: a button popping back out clicks from the map’s (0, 0)', () => {
    const { world, line } = switchWorld({ midtexture: 'SW1COMP' });
    changeSwitchTexture(world, line, true);
    heard(world);
    for (let tic = 0; tic < BUTTONTIME; tic++) updateButtons(world);
    expect(heard(world)).toEqual([{ sfx: 'swtchn', origin: { x: 0, y: 0 } }]);
  });
});
