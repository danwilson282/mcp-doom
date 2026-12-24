import { describe, expect, it } from '@jest/globals';
import { fontLumps } from '../../../../test/helpers/fontWad';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { CAPTION_LATEST, CAPTION_SHORTEST, CAPTION_TICS } from '../../../agent/config/limits';
import { Framebuffer } from '../../../core/render/Framebuffer';
import { loadFont, textWidth } from '../../../core/ui/font';
import { Wad } from '../../../core/wad';
import { Captions, drawCaptions, plain, wrap } from './captions';

const font = loadFont(Wad.fromBuffer(buildWad(fontLumps())));

describe('Captions', () => {
  const after = (captions: Captions, tics: number): Captions['shown'] => {
    for (let i = 0; i < tics; i++) captions.tick();
    return captions.shown;
  };

  it('shows a comment at once, for three seconds', () => {
    const captions = new Captions();
    expect(captions.quiet).toBe(true);
    captions.add('hello');
    expect(captions.shown).toEqual(['hello', null]);
    expect(after(captions, CAPTION_TICS - 1)).toEqual(['hello', null]);
    expect(captions.quiet).toBe(false);
    expect(after(captions, 1)).toEqual([null, null]);
    expect(captions.quiet).toBe(true);
  });

  it('a second one goes in the other box, at once, and each has its whole time and stays where it is', () => {
    const captions = new Captions();
    captions.add('one');
    after(captions, 5);
    captions.add('two');
    expect(captions.shown).toEqual(['one', 'two']);
    expect(after(captions, CAPTION_TICS - 6)).toEqual(['one', 'two']);
    expect(after(captions, 1)).toEqual([null, 'two']);
    captions.add('three');
    expect(captions.shown).toEqual(['three', 'two']);
    expect(after(captions, 4)).toEqual(['three', 'two']);
    expect(after(captions, 1)).toEqual(['three', null]);
  });

  it('a third takes over from the older one, once that has had its least', () => {
    const captions = new Captions();
    captions.add('one');
    after(captions, CAPTION_SHORTEST - 10);
    captions.add('two');
    captions.add('three');
    expect(after(captions, 9)).toEqual(['one', 'two']);
    expect(after(captions, 1)).toEqual(['three', 'two']);
    after(captions, CAPTION_SHORTEST - 10);
    captions.add('four'); // no wait at all
    expect(captions.shown).toEqual(['three', 'four']);
  });

  it('never late by more than a second: one that would be is left out, and so is one that’s been overtaken', () => {
    const captions = new Captions();
    for (const text of ['one', 'two', 'three']) captions.add(text);
    expect(after(captions, CAPTION_LATEST + 1)).toEqual(['one', 'two']);
    expect(after(captions, CAPTION_TICS)).toEqual([null, null]); // three never came

    for (const text of ['one', 'two']) captions.add(text);
    after(captions, CAPTION_SHORTEST - 2);
    captions.add('old news');
    captions.add('news');
    expect(after(captions, 2)).toEqual(['news', 'two']);
    expect(after(captions, CAPTION_TICS)).toEqual([null, null]);
  });

  it('a comment every half second, for a minute: each is on time, and stays long enough', () => {
    const captions = new Captions();
    const seen = new Map<string, { from: number; to: number }>();
    for (let tic = 0; tic < 60 * 35; tic++) {
      if (tic % 17 === 0) captions.add(`${tic}`);
      for (const text of captions.shown) if (text !== null) seen.set(text, { from: seen.get(text)?.from ?? tic, to: tic + 1 });
      captions.tick();
    }
    const all = [...seen].slice(0, -2); // the last two were cut short by the end
    for (const [said, { from, to }] of all) {
      expect(from - Number(said)).toBeLessThanOrEqual(CAPTION_LATEST);
      expect(to - from).toBeGreaterThanOrEqual(CAPTION_SHORTEST);
    }
    expect(all.length).toBeGreaterThan(50); // two boxes, two seconds each: at most 60
  });

  it('clear forgets them all', () => {
    const captions = new Captions();
    for (const text of ['one', 'two', 'three']) captions.add(text);
    captions.clear();
    expect(captions.quiet).toBe(true);
    expect(after(captions, CAPTION_TICS)).toEqual([null, null]);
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

describe('drawCaptions', () => {
  const inked = (...shown: [string | null, string | null]): number[] => {
    const fb = new Framebuffer();
    fb.clear(7);
    drawCaptions(fb, font, shown);
    return [...new Set([...fb.pixels].flatMap((p, i) => (p === 7 ? [] : [Math.floor(i / fb.width)])))];
  };
  const LONG = 'x'.repeat(140);

  it('one at the top, one above the status bar, and the middle clear', () => {
    const top = inked(LONG, null);
    expect(Math.min(...top)).toBeGreaterThanOrEqual(8); // clear of the game's own messages
    expect(Math.max(...top)).toBeLessThan(75);
    const bottom = inked(null, LONG);
    expect(Math.min(...bottom)).toBeGreaterThan(100);
    expect(Math.max(...bottom)).toBeLessThan(168);
    expect(inked(LONG, LONG)).toEqual([...top, ...bottom]);
  });

  it('nothing for nothing', () => {
    expect(inked(null, null)).toEqual([]);
    expect(inked('💚', null)).toEqual([]);
  });
});
