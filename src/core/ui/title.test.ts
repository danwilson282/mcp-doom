import { describe, expect, it } from '@jest/globals';
import { solidPatchLump } from '../../../test/helpers/patchBuilder';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { Framebuffer } from '../render/Framebuffer';
import { Wad } from '../wad/Wad';
import { loadTitlePictures, Title } from './title';

/** A tic with no demos to play: straight on to the next page. */
function tick(title: Title): void {
  if (title.ticker()) while (title.next() !== null);
}

/** Each page and how many tics it stays, over `tics` tics. */
function pages(title: Title, tics: number): string[] {
  const runs: { page: string; tics: number }[] = [];
  for (let i = 0; i < tics; i++) {
    const last = runs.at(-1);
    if (last?.page === title.page) last.tics++;
    else runs.push({ page: title.page, tics: 1 });
    tick(title);
  }
  return runs.map((r) => `${r.page} ${r.tics}`);
}

describe('Title (D_StartTitle, D_PageTicker, D_AdvanceDemo)', () => {
  it('a MAPxx WAD: the title for 11 seconds, the credits, and round again', () => {
    const title = new Title();
    title.start(true);
    expect(pages(title, 385 + 200 + 385)).toEqual(['TITLEPIC 385', 'CREDIT 200', 'TITLEPIC 385']);
  });

  it('an ExMy WAD: a shorter title, and a help page too', () => {
    const title = new Title();
    title.start(false);
    expect(pages(title, 170 + 200 + 200 + 1)).toEqual(['TITLEPIC 170', 'CREDIT 200', 'HELP2 200', 'TITLEPIC 1']);
  });

  it('a demo between each two pages, in a circle; the last page stays until it starts', () => {
    const steps = (mapxx: boolean, n: number): string[] => {
      const title = new Title();
      title.start(mapxx);
      return Array.from({ length: n }, () => title.next() ?? title.page);
    };
    expect(steps(true, 6)).toEqual(['DEMO1', 'CREDIT', 'DEMO2', 'TITLEPIC', 'DEMO3', 'TITLEPIC']);
    expect(steps(false, 7)).toEqual(['DEMO1', 'CREDIT', 'DEMO2', 'HELP2', 'DEMO3', 'DEMO4', 'TITLEPIC']);
    const title = new Title();
    title.start(true);
    title.next();
    expect(title.page).toBe('TITLEPIC');
  });

  it('starting again goes back to the title', () => {
    const title = new Title();
    title.start(true);
    for (let i = 0; i < 400; i++) tick(title);
    expect(title.page).toBe('CREDIT');
    title.start(true);
    expect(title.page).toBe('TITLEPIC');
  });

  it('draws its page over the whole screen; a page the WAD lacks is black', () => {
    const pictures = loadTitlePictures(Wad.fromBuffer(buildWad([{ name: 'TITLEPIC', data: solidPatchLump(320, 200, 9) }])));
    const title = new Title();
    title.start(true);
    const fb = new Framebuffer();
    title.drawer(fb, pictures);
    expect([fb.getPixel(0, 0), fb.getPixel(319, 199)]).toEqual([9, 9]);
    for (let i = 0; i < 385; i++) tick(title);
    title.drawer(fb, pictures);
    expect([fb.getPixel(0, 0), fb.getPixel(319, 199)]).toEqual([0, 0]);
  });

  it('needs at least the title', () => {
    expect(() => loadTitlePictures(Wad.fromBuffer(buildWad([])))).toThrow(/TITLEPIC/);
  });
});
