import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { fontLumps } from '../../../test/helpers/fontWad';
import { solidPatchLump } from '../../../test/helpers/patchBuilder';
import { buildWad, type LumpSpec } from '../../../test/helpers/wadBuilder';
import { Framebuffer } from '../render/Framebuffer';
import { Wad } from '../wad/Wad';
import { Finale, loadFinale, type Story, storyAfter } from './finale';
import { loadFont, textWidth } from './font';

const maps = (secret: boolean): string[] => {
  const all = [
    ...Array.from({ length: 32 }, (_, i) => `MAP${String(i + 1).padStart(2, '0')}`),
    ...Array.from({ length: 36 }, (_, i) => `E${Math.trunc(i / 9) + 1}M${(i % 9) + 1}`),
  ];
  return all.filter((map) => storyAfter(map, secret));
};
const ALL_STORIES = [...maps(true)].map((map) => storyAfter(map, true)!);

describe('storyAfter (G_WorldDone, F_StartFinale)', () => {
  it('ExM8, and MAP06, 11, 20 and 30; MAP15 and 31 only by the secret exit', () => {
    expect(maps(false)).toEqual(['MAP06', 'MAP11', 'MAP20', 'MAP30', 'E1M8', 'E2M8', 'E3M8', 'E4M8']);
    expect(maps(true)).toEqual(['MAP06', 'MAP11', 'MAP15', 'MAP20', 'MAP30', 'MAP31', 'E1M8', 'E2M8', 'E3M8', 'E4M8']);
  });

  it('each has its own words', () => {
    expect(new Set(ALL_STORIES.map(({ text }) => text)).size).toBe(ALL_STORIES.length);
  });
});

describe('Finale: the ticking (F_Ticker)', () => {
  const EPISODE: Story = { flat: 'TILE', text: 'ONE\nTWO', picture: 'VICTORY2' };
  const BREAK: Story = { flat: 'TILE', text: 'ONE\nTWO', picture: null };
  const started = (story: Story): Finale => {
    const finale = new Finale();
    finale.start(story);
    return finale;
  };

  it('types a letter every 3 tics, the first after 13', () => {
    const finale = started(EPISODE);
    const at: Record<string, number> = {};
    for (let tic = 1; tic <= 40; tic++) {
      finale.ticker(false);
      at[finale.shown] ??= tic;
    }
    expect(at).toEqual({ '': 1, O: 13, ON: 16, ONE: 19, 'ONE\n': 22, 'ONE\nT': 25, 'ONE\nTW': 28, 'ONE\nTWO': 31 });
  });

  it('an episode’s: 3 tics a letter and 250 more, then the picture for good; buttons do nothing', () => {
    const finale = started(EPISODE);
    let tics = 1;
    while (finale.ticker(true) !== 'picture') tics++;
    expect(tics).toBe(7 * 3 + 250 + 1);
    expect(finale.stage).toBe('picture');
    for (let i = 0; i < 2000; i++) expect(finale.ticker(true)).toBeNull();
  });

  it('a break between MAPxx levels: waits for a button, and ignores them for the first 51 tics', () => {
    const held = started(BREAK);
    let tics = 1;
    while (held.ticker(true) !== 'done') tics++;
    expect(tics).toBe(52);
    const left = started(BREAK);
    for (let i = 0; i < 2000; i++) expect(left.ticker(false)).toBeNull();
    expect([left.stage, left.ticker(true)]).toEqual(['text', 'done']);
  });

  it('starting again starts from nothing', () => {
    const finale = started(EPISODE);
    while (finale.stage === 'text') finale.ticker(false);
    finale.start(BREAK);
    expect([finale.stage, finale.shown]).toEqual(['text', '']);
  });
});

describe('Finale: the drawing (F_Drawer)', () => {
  /** A tile whose pixels are 1 in its top left corner and 2 elsewhere. */
  const tile = new Uint8Array(4096).fill(2);
  tile[0] = 1;
  const LUMPS: LumpSpec[] = [
    ...fontLumps(),
    { name: 'FLOOR4_8', data: tile },
    { name: 'CREDIT', data: solidPatchLump(320, 200, 7) },
    { name: 'PFUB1', data: solidPatchLump(320, 200, 8) },
    { name: 'PFUB2', data: solidPatchLump(320, 200, 9) },
  ];
  const graphics = loadFinale(Wad.fromBuffer(buildWad(LUMPS)));
  const draw = (finale: Finale): Framebuffer => {
    const fb = new Framebuffer();
    finale.drawer(fb, graphics);
    return fb;
  };
  const after = (story: Story, tics: number): Framebuffer => {
    const finale = new Finale();
    finale.start(story);
    for (let i = 0; i < tics; i++) finale.ticker(false);
    return draw(finale);
  };

  it('tiles the whole screen, and writes from (10, 10), a line every 11 rows', () => {
    const story: Story = { flat: 'FLOOR4_8', text: 'B\nC', picture: null };
    const empty = after(story, 0);
    expect([[0, 0], [1, 0], [64, 0], [256, 192], [319, 199]].map(([x, y]) => empty.getPixel(x!, y!))).toEqual([1, 2, 1, 1, 2]);
    const written = after(story, 100);
    expect([written.getPixel(10, 10), written.getPixel(10, 21), written.getPixel(9, 10)]).toEqual([66, 67, 2]);
    expect(after(story, 13).getPixel(10, 21)).toBe(2); // not typed yet
  });

  it('a tile or a picture the WAD lacks is black', () => {
    expect(after({ flat: 'NONE', text: '', picture: null }, 0).pixels.every((c) => c === 0)).toBe(true);
    expect(after({ flat: 'NONE', text: '', picture: 'ENDPIC' }, 251).pixels.every((c) => c === 0)).toBe(true);
  });

  it('shows the picture', () => {
    expect(after({ flat: 'FLOOR4_8', text: '', picture: 'CREDIT' }, 251).pixels.every((c) => c === 7)).toBe(true);
  });

  it('episode 1 ends with the credits, or with a help page in a WAD from before episode 4', () => {
    const pictureOf = (extra: LumpSpec[]): number => {
      const wad = Wad.fromBuffer(buildWad([...LUMPS, { name: 'HELP2', data: solidPatchLump(320, 200, 5) }, ...extra]));
      const { pictures } = loadFinale(wad);
      return pictures.get('CREDIT')!.columns[0]![0]!.pixels[0]!;
    };
    expect([pictureOf([]), pictureOf([{ name: 'E4M1', data: new Uint8Array(0) }])]).toEqual([5, 7]);
  });

  it('episode 3’s is two screens wide, and slides from the second to the first', () => {
    const at = (tics: number): number[] => {
      const fb = after({ flat: 'FLOOR4_8', text: '', picture: 'PFUB' }, 251 + tics);
      return [fb.getPixel(0, 0), fb.getPixel(160, 0), fb.getPixel(319, 0)];
    };
    expect([at(0), at(231), at(230 + 320), at(230 + 640), at(3000)]).toEqual([[9, 9, 9], [9, 9, 9], [8, 9, 9], [8, 8, 8], [8, 8, 8]]);
  });

  it('a WAD without the font is an error', () => {
    expect(() => loadFinale(Wad.fromBuffer(buildWad([LUMPS.at(-1)!])))).toThrow(/STCFN/);
  });
});

describeIfWad('freedoom2.wad', 'the stories', (wadPath) => {
  it('fit on the screen in the real font', () => {
    const font = loadFont(Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer));
    for (const { text } of ALL_STORIES) {
      const lines = text.split('\n');
      expect(10 + lines.length * 11).toBeLessThanOrEqual(200);
      for (const line of lines) expect([line, textWidth(font, line) <= 310]).toEqual([line, true]);
    }
  });
});
