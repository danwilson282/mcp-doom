import { describe, expect, it } from '@jest/globals';
import { fontLumps } from '../../../test/helpers/fontWad';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { Framebuffer } from '../render/Framebuffer';
import { Wad } from '../wad/Wad';
import { drawText, loadFont } from './font';
import { HU_MSGTIMEOUT, Hud, mapTitle } from './hud';

const font = loadFont(Wad.fromBuffer(buildWad(fontLumps())));
const box = (message: string | null = null) => ({ message });

describe('Hud#ticker (HU_Ticker): the message and its timer', () => {
  it('takes the message out of the player’s mailbox and shows it for 4 seconds: 140 tics', () => {
    const hud = new Hud();
    const player = box('A chainsaw!');
    let shown = 0;
    for (let i = 0; i < 300; i++) {
      hud.ticker(player);
      if (hud.message === 'A chainsaw!') shown++;
    }
    expect(player.message).toBeNull();
    expect([shown, HU_MSGTIMEOUT]).toEqual([140, 140]);
    expect(hud.message).toBeNull();
  });

  it('a new message replaces the old one and starts the time again', () => {
    const hud = new Hud();
    const player = box('one');
    for (let i = 0; i < 100; i++) hud.ticker(player);
    player.message = 'two';
    for (let i = 0; i < 140; i++) hud.ticker(player);
    expect(hud.message).toBe('two');
    hud.ticker(player);
    expect(hud.message).toBeNull();
  });

  it('a new level starts with none', () => {
    const hud = new Hud();
    hud.ticker(box('hello'));
    hud.start('MAP02');
    expect(hud.message).toBeNull();
    hud.ticker(box());
    expect(hud.message).toBeNull();
  });
});

describe('Hud#ticker with messages turned off', () => {
  it('leaves them in the mailbox', () => {
    const hud = new Hud();
    const player = box('hello');
    hud.ticker(player, false);
    expect([hud.message, player.message]).toEqual([null, 'hello']);
  });

  it('a forced one shows anyway, and nothing replaces it until its time is up', () => {
    const hud = new Hud();
    const player = box('Messages OFF');
    hud.force();
    hud.ticker(player, false);
    expect(hud.message).toBe('Messages OFF');
    player.message = 'a clip';
    for (let i = 0; i < 139; i++) hud.ticker(player, true);
    expect(hud.message).toBe('Messages OFF');
    hud.ticker(player, true);
    expect(hud.message).toBe('a clip');
  });
});

describe('Hud#responder (HU_Responder)', () => {
  it('Enter shows the last message again, for the full time; not one from the last level', () => {
    const hud = new Hud();
    const enter = { type: 'keydown', key: 'enter' } as const;
    expect(hud.responder(enter)).toBe(false); // nothing said yet
    hud.ticker(box('hello'));
    for (let i = 0; i < 200; i++) hud.ticker(box());
    expect([hud.message, hud.responder({ type: 'keydown', key: 'up' }), hud.responder(enter)]).toEqual([null, false, true]);
    for (let i = 0; i < 139; i++) hud.ticker(box());
    expect(hud.message).toBe('hello');
    hud.ticker(box());
    expect(hud.message).toBeNull();
    hud.start('MAP02');
    expect(hud.responder(enter)).toBe(false);
  });
});

describe('Hud#drawer (HU_Drawer)', () => {
  const drawn = (hud: Hud, automap: boolean): number => {
    const fb = new Framebuffer();
    hud.drawer(fb, font, automap);
    return fb.hash();
  };
  const expected = (...lines: [number, string][]): number => {
    const fb = new Framebuffer();
    for (const [y, text] of lines) drawText(fb, font, 0, y, text);
    return fb.hash();
  };

  it('draws the message at the top left, and on the automap the title too, its feet on row 167', () => {
    const hud = new Hud();
    hud.start('MAP07');
    expect(drawn(hud, false)).toBe(expected());
    expect(drawn(hud, true)).toBe(expected([160, 'level 7']));
    hud.ticker(box('Supercharge!'));
    expect(drawn(hud, false)).toBe(expected([0, 'Supercharge!']));
    expect(drawn(hud, true)).toBe(expected([0, 'Supercharge!'], [160, 'level 7']));
  });
});

describe('mapTitle', () => {
  it('is "level 7" or "E1M3", or the name itself for anything else', () => {
    expect(['MAP07', 'MAP30', 'E1M3', 'FOO'].map(mapTitle)).toEqual(['level 7', 'level 30', 'E1M3', 'FOO']);
  });
});
