import { describe, expect, it } from '@jest/globals';
import { fontLumps, glyphWidth } from '../../../test/helpers/fontWad';
import { solidPatchLump } from '../../../test/helpers/patchBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_hard, sk_medium, sk_nightmare } from '../game/skill';
import { Framebuffer } from '../render/Framebuffer';
import { Wad } from '../wad/Wad';
import type { KeyEvent } from './events';
import { ENDGAME_MESSAGE, loadMenuGraphics, Menu, NIGHTMARE_MESSAGE, QUIT_MESSAGE } from './menu';
import { defaultOptions } from './options';

const down = (key: string): KeyEvent => ({ type: 'keydown', key });

/** A menu for a WAD with these episodes (none: MAPxx), what it asked the game for, and a way to press keys. */
function setup(episodes: readonly number[] = [], playing = true) {
  const asked: string[] = [];
  const options = defaultOptions();
  const sounds: string[] = [];
  const menu = new Menu({
    episodes: () => episodes,
    newGame: (skill, episode) => asked.push(`new game: skill ${skill}, episode ${episode}`),
    quit: () => asked.push('quit'),
    options,
    playing: () => playing,
    endGame: () => asked.push('end game'),
    toggleMessages: () => (options.showMessages = !options.showMessages),
    startSound: (sfx) => sounds.push(sfx),
  });
  const press = (...keys: string[]): boolean[] => keys.map((key) => menu.responder(down(key)));
  const at = (): string => (menu.active ? `${menu.current} ${menu.itemOn}` : 'closed');
  /** The sounds pressing `keys` makes. */
  const heard = (...keys: string[]): string => {
    sounds.length = 0;
    press(...keys);
    return sounds.join(' ');
  };
  return { menu, asked, press, at, options, heard };
}

describe('Menu#responder (M_Responder): moving about', () => {
  it('closed, it only wants Escape, which opens the main menu; Escape again closes it', () => {
    const { press, at } = setup();
    expect(press('up', 'enter', 'n')).toEqual([false, false, false]);
    expect(at()).toBe('closed');
    expect(press('escape')).toEqual([true]);
    expect(at()).toBe('main 0');
    expect(press('escape')).toEqual([true]);
    expect(at()).toBe('closed');
  });

  it('up and down move the cursor, wrapping at both ends', () => {
    const { press, at } = setup();
    press('escape', 'enter');
    expect(at()).toBe('skill 2'); // Hurt me plenty, to start with
    const seen = ['down', 'down', 'down', 'up'].map((key) => (press(key), at()));
    expect(seen).toEqual(['skill 3', 'skill 4', 'skill 0', 'skill 4']);
  });

  it('an item’s letter jumps to it, looking below the cursor first', () => {
    const { press, at } = setup();
    press('escape', 'q');
    expect(at()).toBe('main 2');
    press('n');
    expect(at()).toBe('main 0');
    press('enter', 'h');
    expect(at()).toBe('skill 1'); // Hey, not too rough: found from the top again
    press('h');
    expect(at()).toBe('skill 2'); // the next one below
  });

  it('Backspace goes back a menu, and does nothing in the first', () => {
    const { press, at } = setup();
    press('escape', 'enter', 'backspace');
    expect(at()).toBe('main 0');
    press('backspace');
    expect(at()).toBe('main 0');
  });

  it('remembers where the cursor was when you come back', () => {
    const { press, at } = setup();
    press('escape', 'q', 'escape', 'escape');
    expect(at()).toBe('main 2');
  });

  it('leaves alone key releases and keys that mean nothing here', () => {
    const { menu, press } = setup();
    press('escape');
    expect(menu.responder({ type: 'keyup', key: 'down' })).toBe(false);
    expect(press('x', 'ctrl')).toEqual([false, false]);
  });
});

describe('Menu#responder: what the items do', () => {
  it('New Game, then a skill, asks for a game and closes', () => {
    const { asked, press, at } = setup();
    press('escape', 'enter', 'down', 'enter');
    expect([asked, at()]).toEqual([[`new game: skill ${sk_hard}, episode 1`], 'closed']);
  });

  it('a WAD with episodes asks which first, and Backspace returns there', () => {
    const { asked, press, at } = setup([1, 2, 3]);
    press('escape', 'enter');
    expect(at()).toBe('episode 0');
    press('up');
    expect(at()).toBe('episode 2'); // three of them, so up from the first is the third
    press('enter', 'backspace');
    expect(at()).toBe('episode 2');
    press('enter', 'enter');
    expect(asked).toEqual([`new game: skill ${sk_medium}, episode 3`]);
  });

  it('nightmare asks if you’re sure: only y starts it', () => {
    const { menu, asked, press, at } = setup();
    press('escape', 'enter', 'n');
    expect(at()).toBe(`skill ${sk_nightmare}`);
    press('enter');
    expect(menu.message).toBe(NIGHTMARE_MESSAGE);
    expect(press('x')).toEqual([false]); // not an answer: still asking
    expect(menu.message).toBe(NIGHTMARE_MESSAGE);
    press('n');
    expect([asked, menu.message, at()]).toEqual([[], null, 'closed']);
    press('escape', 'enter', 'enter', 'y');
    expect(asked).toEqual([`new game: skill ${sk_nightmare}, episode 1`]);
  });

  it('Quit asks too', () => {
    const { menu, asked, press, at } = setup();
    press('escape', 'q', 'enter');
    expect(menu.message).toBe(QUIT_MESSAGE);
    press('escape');
    expect([asked, at()]).toEqual([[], 'closed']);
    press('escape', 'enter', 'y');
    expect([asked, at()]).toEqual([['quit'], 'closed']);
  });
});

describe('Menu: the options', () => {
  function open(playing = true) {
    const all = setup([], playing);
    all.press('escape', 'o', 'enter');
    return all;
  }

  it('the cursor skips the rows the sliders take', () => {
    const { press, at } = open();
    const seen = [at(), ...['down', 'down', 'down', 'down', 'up'].map((key) => (press(key), at()))];
    expect(seen).toEqual(['options 0', 'options 1', 'options 2', 'options 4', 'options 0', 'options 4']);
    press('backspace');
    expect(at()).toBe('main 1');
  });

  it('left and right move a slider, and stop at the ends', () => {
    const { press, options } = open();
    press('s');
    expect(options.screenblocks).toBe(10);
    press('right', 'right', 'right');
    expect(options.screenblocks).toBe(11);
    for (let i = 0; i < 12; i++) press('left');
    expect(options.screenblocks).toBe(3);
    press('enter'); // counts as right
    expect(options.screenblocks).toBe(4);
    press('down');
    for (let i = 0; i < 12; i++) press('right');
    expect(options.mouseSensitivity).toBe(9);
    for (let i = 0; i < 12; i++) press('left');
    expect(options.mouseSensitivity).toBe(0);
  });

  it('left and right do nothing on an item that isn’t a slider, but are still taken', () => {
    const { press, options } = open();
    expect(press('left', 'right')).toEqual([true, true]);
    expect(options).toEqual(defaultOptions());
  });

  it('Enter turns the messages off and on, and the menu stays', () => {
    const { press, options, at } = open();
    press('m', 'enter');
    expect([options.showMessages, at()]).toEqual([false, 'options 1']);
    press('enter');
    expect(options.showMessages).toBe(true);
  });

  it('End Game asks first, and does nothing if no game is on', () => {
    const { menu, asked, press, at } = open();
    press('enter');
    expect(menu.message).toBe(ENDGAME_MESSAGE);
    press('y');
    expect([asked, at()]).toEqual([['end game'], 'closed']);
    const title = open(false);
    title.press('enter');
    expect([title.menu.message, title.at()]).toEqual([null, 'options 0']);
  });
});

describe('Menu#drawer (M_Drawer)', () => {
  const lump = (name: string, color: number) => ({ name, data: solidPatchLump(10, 10, color) });
  const wadOf = (names: string[]) => Wad.fromBuffer(buildWad([...names.map((name, i) => lump(name, i + 1)), ...fontLumps()]));
  const NAMES = ['M_DOOM', 'M_NGAME', 'M_OPTION', 'M_QUITG', 'M_OPTTTL', 'M_ENDGAM', 'M_MESSG', 'M_MSGON', 'M_MSGOFF', 'M_SCRNSZ', 'M_MSENS', 'M_THERML', 'M_THERMM', 'M_THERMR', 'M_THERMO', 'M_NEWG', 'M_SKILL', 'M_JKILL', 'M_ROUGH', 'M_HURT', 'M_ULTRA', 'M_NMARE', 'M_SKULL1', 'M_SKULL2'];
  const color = (name: string): number => NAMES.indexOf(name) + 1;
  const gfx = loadMenuGraphics(wadOf(NAMES));
  const draw = (menu: Menu): Framebuffer => {
    const fb = new Framebuffer();
    menu.drawer(fb, gfx);
    return fb;
  };

  it('draws nothing while closed', () => {
    expect(draw(setup().menu).hash()).toBe(new Framebuffer().hash());
  });

  it('draws the title, an item every 16 rows and the skull left of the chosen one', () => {
    const { menu, press } = setup();
    press('escape', 'down');
    const fb = draw(menu);
    expect([fb.getPixel(94, 2), fb.getPixel(97, 64), fb.getPixel(97, 80), fb.getPixel(97, 96)]).toEqual([color('M_DOOM'), color('M_NGAME'), color('M_OPTION'), color('M_QUITG')]);
    expect([fb.getPixel(65, 64), fb.getPixel(65, 80)]).toEqual([0, color('M_SKULL1')]);
  });

  it('the skull’s eyes blink every 8 tics, the first time after 10', () => {
    const { menu, press } = setup();
    press('escape');
    const skulls = Array.from({ length: 27 }, () => (menu.ticker(), draw(menu).getPixel(65, 64) - color('M_SKULL1')));
    expect(skulls.join('')).toBe('0'.repeat(9) + '1'.repeat(8) + '0'.repeat(8) + '11');
  });

  it('a message is centred both ways, line by line, instead of the menu', () => {
    const { menu, press } = setup();
    press('escape');
    menu.startMessage('BB\n\nC', () => {});
    const fb = draw(menu);
    expect(fb.getPixel(97, 64)).toBe(0); // no menu
    const top = 100 - Math.trunc((3 * 7) / 2);
    const [b, c] = [66, 67];
    expect([fb.getPixel(160 - glyphWidth(b), top - 1), fb.getPixel(160 - glyphWidth(b), top)]).toEqual([0, b]);
    expect(fb.getPixel(160 - Math.trunc(glyphWidth(c) / 2), top + 14)).toBe(c);
  });

  it('the options: messages on or off, and each slider under its item, its knob 8 pixels a step', () => {
    const { menu, press, options } = setup();
    press('escape', 'o', 'enter');
    options.mouseSensitivity = 2;
    const fb = draw(menu);
    expect([fb.getPixel(108, 15), fb.getPixel(60, 37), fb.getPixel(180, 53)]).toEqual([color('M_OPTTTL'), color('M_ENDGAM'), color('M_MSGON')]);
    const slider = (y: number, x: number): number => fb.getPixel(x, y);
    // The screen size's 9 steps, on the 8th (10 blocks), then the mouse's 10, on the 3rd.
    expect([60, 68, 68 + 7 * 8, 68 + 9 * 8].map((x) => slider(85, x))).toEqual(['M_THERML', 'M_THERMM', 'M_THERMO', 'M_THERMR'].map(color));
    expect([60, 68, 68 + 2 * 8, 68 + 10 * 8].map((x) => slider(117, x))).toEqual(['M_THERML', 'M_THERMM', 'M_THERMO', 'M_THERMR'].map(color));
    options.showMessages = false;
    expect(draw(menu).getPixel(180, 53)).toBe(color('M_MSGOFF'));
  });

  it('needs the pictures every WAD has; the episodes’ only for the episodes there are', () => {
    expect(() => loadMenuGraphics(wadOf(NAMES.slice(1)))).toThrow(/M_DOOM/);
    expect(loadMenuGraphics(wadOf([...NAMES, 'M_EPISOD', 'M_EPI1'])).patches.has('M_EPI1')).toBe(true);
  });
});

describe('Menu: the sounds', () => {
  it('one for each kind of thing you can do', () => {
    const { heard } = setup([], true);
    expect(heard('escape')).toBe('swtchn'); // open
    expect(heard('down', 'up', 'o')).toBe('pstop pstop pstop'); // move, or jump
    expect(heard('enter')).toBe('pistol'); // choose
    expect(heard('down', 'right', 'left')).toBe('pstop'); // not a slider: nothing to slide
    expect(heard('s', 'right', 'left', 'enter')).toBe('pstop stnmov stnmov stnmov');
    expect(heard('backspace')).toBe('swtchn');
    expect(heard('backspace')).toBe(''); // nowhere further back
    expect(heard('escape')).toBe('swtchx'); // close
  });

  it('a question’s answer closes it, with the closing sound', () => {
    const { heard } = setup([], true);
    heard('escape', 'q', 'enter');
    expect(heard('n')).toBe('swtchx');
    heard('escape', 'q', 'enter');
    expect(heard('y')).toBe('swtchx');
    expect(heard('y')).toBe(''); // closed: not ours
  });

  it('End Game with no game on grunts, as well as the usual bang', () => {
    const { heard } = setup([], false);
    heard('escape', 'o', 'enter', 'e');
    expect(heard('enter')).toBe('oof pistol');
  });
});
