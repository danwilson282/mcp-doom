import { describe, expect, it } from '@jest/globals';
import { fontLumps } from '../../../../test/helpers/fontWad';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { CAPTION_SHORTEST, CAPTION_TICS } from '../../../agent/config/limits';
import { Framebuffer } from '../../../core/render/Framebuffer';
import { loadFont, textWidth } from '../../../core/ui/font';
import { Wad } from '../../../core/wad';
import { Captions, drawCaption, plain, wrap } from './captions';

const font = loadFont(Wad.fromBuffer(buildWad(fontLumps())));

describe('Captions', () => {
  const after = (captions: Captions, tics: number): string | null => {
    for (let i = 0; i < tics; i++) captions.tick();
    return captions.shown;
  };

  it('shows a comment at once, for three seconds', () => {
    const captions = new Captions();
    expect(captions.shown).toBeNull();
    captions.add('hello');
    expect(captions.shown).toBe('hello');
    expect(after(captions, CAPTION_TICS - 1)).toBe('hello');
    expect(after(captions, 1)).toBeNull();
  });

  it('a second one waits until the first has had its least, then takes its place', () => {
    const captions = new Captions();
    captions.add('one');
    after(captions, 5);
    captions.add('two');
    expect(after(captions, CAPTION_SHORTEST - 6)).toBe('one');
    expect(after(captions, 1)).toBe('two');
    expect(after(captions, CAPTION_TICS - 1)).toBe('two'); // and gets its whole time
    expect(after(captions, 1)).toBeNull();
  });

  it('one that comes later than that takes over at once', () => {
    const captions = new Captions();
    captions.add('one');
    after(captions, CAPTION_SHORTEST + 1);
    captions.add('two');
    expect(captions.shown).toBe('two');
  });

  it('several at once are shown in turn, and clear forgets them', () => {
    const captions = new Captions();
    for (const text of ['one', 'two', 'three']) captions.add(text);
    expect([captions.shown, after(captions, CAPTION_SHORTEST), after(captions, CAPTION_SHORTEST)]).toEqual(['one', 'two', 'three']);
    captions.add('four');
    captions.clear();
    expect(captions.shown).toBeNull();
    expect(after(captions, CAPTION_TICS)).toBeNull();
  });
});

describe('wrap', () => {
  it('breaks between words, as late as it can', () => {
    const width = textWidth(font, 'HELLO BIG');
    expect(wrap(font, 'hello big world', width)).toEqual(['hello big', 'world']);
    expect(wrap(font, 'hello', width)).toEqual(['hello']);
    expect(wrap(font, '', width)).toEqual([]);
  });

  it('a word too long for a line is broken where it has to be', () => {
    const width = textWidth(font, 'AAAA');
    const lines = wrap(font, 'a bbbbbbbbbb c', width);
    expect(lines.join('').replaceAll(' ', '')).toBe('abbbbbbbbbbc');
    for (const line of lines) expect(textWidth(font, line)).toBeLessThanOrEqual(width);
  });
});

describe('plain', () => {
  it('what the game’s font can show: straight quotes, no accents, no emoji', () => {
    expect(plain('“Ooh” — it’s a café… 💚 `tacky`')).toBe('"Ooh" - it\'s a cafe... \'tacky\'');
    expect(plain('💚')).toBe('');
  });
});

describe('drawCaption', () => {
  it('draws in the top of the picture, and nothing for nothing', () => {
    const fb = new Framebuffer();
    fb.clear(7);
    drawCaption(fb, font, '💚');
    expect(new Set(fb.pixels)).toEqual(new Set([7]));
    drawCaption(fb, font, 'x'.repeat(140));
    const rows = [...fb.pixels].flatMap((p, i) => (p === 7 ? [] : [Math.floor(i / fb.width)]));
    expect(Math.min(...rows)).toBeGreaterThanOrEqual(8); // clear of the game's own messages
    expect(Math.max(...rows)).toBeLessThan(100); // and of the middle, where the action is
  });
});
