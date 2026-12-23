import { describe, expect, it } from '@jest/globals';
import { patchLump, solidPatchLump } from '../../../test/helpers/patchBuilder';
import { buildWad, type LumpSpec } from '../../../test/helpers/wadBuilder';
import type { SoundEvent } from '../audio/sounds';
import { Framebuffer } from '../render/Framebuffer';
import { Wad } from '../wad/Wad';
import { Intermission, type IntermissionGraphics, loadIntermission, type Tally } from './intermission';

const TALLY: Tally = {
  last: 'MAP01', next: 'MAP02', didsecret: false,
  kills: 3, maxkills: 4, items: 1, maxitems: 3, secrets: 0, maxsecrets: 2, time: 35 * 65 + 34, par: 30,
};

function started(over: Partial<Tally> = {}): Intermission {
  const wi = new Intermission();
  wi.start({ ...TALLY, ...over });
  return wi;
}
/** Runs up to `n` tics without a press; returns whether it ended. */
function wait(wi: Intermission, n: number): boolean {
  for (let i = 0; i < n; i++) if (wi.ticker(false)) return true;
  return false;
}
/** Tics without a press until `until` holds. */
function ticsUntil(wi: Intermission, until: () => boolean): number {
  let tics = 0;
  while (!until() && tics < 5000) {
    wi.ticker(false);
    tics++;
  }
  return tics;
}

describe('Intermission: the counting (WI_updateStats)', () => {
  it('waits a second, counts kills by 2%, waits, and so on (printed)', () => {
    const wi = started();
    const rows: string[] = [];
    let stage = 0;
    for (let tic = 1; wi.counts.stage < 10; tic++) {
      wi.ticker(false);
      if (wi.counts.stage !== stage) {
        ({ stage } = wi.counts);
        const { kills, items, secrets, time, par } = wi.counts;
        rows.push([tic, stage, kills, items, secrets, time, par].join(' '));
      }
    }
    console.log(['tic stage kills items secrets time par', ...rows].join('\n'));
    // -1 is "not shown yet". 75% takes 38 tics, 33% takes 17, 0% one, 65 seconds 22.
    expect(rows).toEqual([
      '1 1 -1 -1 -1 -1 -1',
      '35 2 -1 -1 -1 -1 -1',
      '73 3 75 -1 -1 -1 -1',
      '108 4 75 -1 -1 -1 -1',
      '125 5 75 33 -1 -1 -1',
      '160 6 75 33 -1 -1 -1',
      '161 7 75 33 0 -1 -1',
      '196 8 75 33 0 -1 -1',
      '218 9 75 33 0 65 30',
      '253 10 75 33 0 65 30',
    ]);
  });

  it('a level with nothing to find scores 0%, and more kills than monsters goes over 100', () => {
    const wi = started({ kills: 6, maxkills: 4, items: 0, maxitems: 0, secrets: 0, maxsecrets: 0 });
    wi.ticker(true);
    expect(wi.counts).toMatchObject({ stage: 10, kills: 150, items: 0, secrets: 0 });
  });

  it('a press finishes the counting at once; it takes another to go on', () => {
    const wi = started();
    wait(wi, 50);
    wi.ticker(true);
    expect(wi.counts).toEqual({ stage: 10, kills: 75, items: 33, secrets: 0, time: 65, par: 30 });
    expect(wait(wi, 1000)).toBe(false);
    expect(wi.screen).toBe('stats');
  });
});

describe('Intermission: moving on', () => {
  const counted = (over: Partial<Tally> = {}): Intermission => {
    const wi = started(over);
    wi.ticker(true);
    wi.ticker(true);
    return wi;
  };

  it('MAPxx: the next level’s name for 10 tics, then it’s over', () => {
    const wi = counted();
    expect(wi.screen).toBe('leaving');
    expect([wait(wi, 9), wait(wi, 1)]).toEqual([false, true]);
  });

  it('ExMy: the map for 4 seconds, with "you are here" on for 20 tics of every 32, then the same', () => {
    const wi = counted({ last: 'E1M1', next: 'E1M2' });
    expect(wi.screen).toBe('map');
    const on = Array.from({ length: 64 }, () => (wi.ticker(false), wi.pointer));
    expect(on.filter(Boolean)).toHaveLength(40);
    expect(ticsUntil(wi, () => wi.screen === 'leaving')).toBe(140 - 64);
    expect([wi.pointer, wait(wi, 10)]).toEqual([true, true]);
  });

  it('ExMy: a press cuts the map short', () => {
    const wi = counted({ last: 'E1M1', next: 'E1M2' });
    wait(wi, 5);
    wi.ticker(true);
    expect(wi.screen).toBe('leaving');
  });

  it('starting again starts from nothing', () => {
    const wi = counted();
    wi.start(TALLY);
    expect(wi.screen).toBe('stats');
    expect(wi.counts).toEqual({ stage: 1, kills: -1, items: -1, secrets: -1, time: -1, par: -1 });
  });
});

describe('Intermission: the drawing (WI_Drawer)', () => {
  // Every picture is a plain block of its own colour. Digit n is colour 100 + n.
  const COLORS = {
    INTERPIC: 1, WIMAP0: 2, WIF: 10, WIENTER: 11, WIOSTK: 12, WIOSTI: 13, WISCRT2: 14, WITIME: 15, WIPAR: 16,
    WIPCNT: 17, WICOLON: 18, WISUCKS: 19, CWILV00: 20, CWILV01: 21, WILV00: 22, WILV01: 23, WILV03: 24, WISPLAT: 30,
  } as const;
  const SIZES: Partial<Record<string, [number, number]>> = { INTERPIC: [320, 200], WIMAP0: [320, 200], WICOLON: [4, 12], WISPLAT: [6, 6], WISUCKS: [40, 12] };
  /** A block with its hot spot moved, for the pointers. */
  const pointer = (color: number, leftoffset: number): Uint8Array<ArrayBuffer> =>
    patchLump({ width: 8, height: 8, leftoffset, columns: Array.from({ length: 8 }, () => [{ topdelta: 0, pixels: Array<number>(8).fill(color) }]) });
  const lumps = (): LumpSpec[] => [
    ...Object.entries(COLORS).map(([name, color]) => ({ name, data: solidPatchLump(...(SIZES[name] ?? ([20, 12] as [number, number])), color) })),
    ...Array.from({ length: 10 }, (_, n) => ({ name: `WINUM${n}`, data: solidPatchLump(10, 12, 100 + n) })),
    { name: 'WIURH0', data: pointer(31, 100) }, // reaches 100 to the left of its spot
    { name: 'WIURH1', data: pointer(32, 0) },
  ];
  const load = (list = lumps()): IntermissionGraphics => loadIntermission(Wad.fromBuffer(buildWad(list)));
  const graphics = load();
  const draw = (wi: Intermission, g = graphics): Framebuffer => {
    const fb = new Framebuffer();
    wi.drawer(fb, g);
    return fb;
  };
  /** The colours along a row, without repeats or the background. */
  const along = (fb: Framebuffer, y: number, background = 1): number[] =>
    Array.from({ length: 320 }, (_, x) => fb.getPixel(x, y)).filter((c, x, row) => c !== background && c !== row[x - 1]);

  it('before the counting: the level’s name, "finished", and the labels with no numbers', () => {
    const fb = draw(started());
    expect(along(fb, 2)).toEqual([20]);
    expect([fb.getPixel(149, 2), fb.getPixel(150, 2), fb.getPixel(169, 2)]).toEqual([1, 20, 20]); // centred
    expect(along(fb, 2 + 15)).toEqual([10]);
    expect([50, 68, 86, 168].map((y) => along(fb, y))).toEqual([[12], [13], [14], [15, 16]]);
  });

  it('after it: percentages that end at x 270, and times', () => {
    const wi = started();
    wi.ticker(true);
    const fb = draw(wi);
    expect(along(fb, 50)).toEqual([12, 107, 105, 17]); // 75%
    expect([fb.getPixel(249, 50), fb.getPixel(250, 50), fb.getPixel(269, 50), fb.getPixel(270, 50)]).toEqual([1, 107, 105, 17]);
    expect(along(fb, 68)).toEqual([13, 103, 17]); // 33%: two 3s side by side
    expect(along(fb, 86)).toEqual([14, 100, 17]); // 0%
    expect(along(fb, 168)).toEqual([15, 100, 101, 18, 100, 105, 16, 18, 103, 100]); // 01:05, and :30
  });

  it('hours, then "sucks" from an hour on; no par if the map has none', () => {
    const time = (seconds: number): number[] => {
      const wi = started({ time: seconds * 35, par: null });
      wi.ticker(true);
      return along(draw(wi), 168);
    };
    expect(time(61 * 59)).toEqual([15, 105, 109, 18, 105, 109]); // 59:59
    expect(time(61 * 59 + 1)).toEqual([15, 19]);
  });

  it('then the level being entered', () => {
    const wi = started();
    wi.ticker(true);
    wi.ticker(true);
    const fb = draw(wi);
    expect([along(fb, 2), along(fb, 17), along(fb, 50)]).toEqual([[11], [21], []]);
  });

  it('nothing to enter after the last level: only the background', () => {
    const wi = started({ next: null });
    wi.ticker(true);
    wi.ticker(true);
    expect(draw(wi).pixels.every((c) => c === 1)).toBe(true);
  });

  /** Leaves the ExMy stats for the map, with the pointer on. */
  function onMap(over: Partial<Tally>): Framebuffer {
    const wi = started({ last: 'E1M1', next: 'E1M2', ...over });
    wi.ticker(true);
    wi.ticker(true);
    while (!wi.pointer) wi.ticker(false);
    return draw(wi);
  }

  it('ExMy: the episode’s map, a splat on each level done, and the pointer that fits on the next', () => {
    const fb = onMap({});
    expect([fb.getPixel(0, 199), fb.getPixel(185, 164)]).toEqual([2, 30]);
    expect(fb.getPixel(148, 143)).toBe(2); // M2's spot, but WIURH0 lies to its left
    expect(fb.getPixel(48, 143)).toBe(31);
    // M4 is at (209, 102). M3 at (69, 122) is too near the left edge for WIURH0, so WIURH1.
    expect(onMap({ last: 'E1M2', next: 'E1M3' }).getPixel(69, 122)).toBe(32);
  });

  it('ExMy: coming back from the secret level marks it, and the levels before the next', () => {
    const fb = onMap({ last: 'E1M9', next: 'E1M4', didsecret: true });
    const done = [[185, 164], [148, 143], [69, 122], [71, 24]] as const; // M1, M2, M3, M9
    expect(done.map(([x, y]) => fb.getPixel(x, y))).toEqual([30, 30, 30, 30]);
    expect(fb.getPixel(116, 89)).toBe(2); // not M5
  });

  it('episode 4 has no map, only the names', () => {
    expect(onMap({ last: 'E4M1', next: 'E4M2' }).pixels.every((c) => c === 1 || c === 11)).toBe(true);
  });

  it('a WAD without the numbers is an error; without the maps, the names or the marks it isn’t', () => {
    const without = (re: RegExp): LumpSpec[] => lumps().filter(({ name }) => !re.test(name));
    expect(() => load(without(/WINUM3/))).toThrow(/WINUM3/);
    const bare = load(without(/WIMAP|WILV|WISPLAT|WIURH/));
    const wi = started({ last: 'E1M1', next: 'E1M2' });
    expect(draw(wi, bare).getPixel(0, 199)).toBe(1); // INTERPIC instead
  });
});

describe('Intermission: the sounds', () => {
  function listening(over: Partial<Tally> = {}) {
    const sounds: SoundEvent[] = [];
    const wi = new Intermission({ sounds });
    wi.start({ ...TALLY, ...over });
    const heard = (pressed = false): string => {
      sounds.length = 0;
      wi.ticker(pressed);
      expect(sounds.every(({ origin }) => origin === null)).toBe(true);
      return sounds.map(({ sfx }) => sfx).join(' ');
    };
    return { wi, heard };
  }

  it('a shot every 4 tics while a figure climbs, and a bang when it’s there', () => {
    const { wi, heard } = listening();
    const rows: string[] = [];
    for (let tic = 1; wi.counts.stage < 4; tic++) {
      const sfx = heard();
      if (sfx) rows.push(`${tic} ${sfx}`);
    }
    // Kills climb on tics 36 to 73: 75% by 2s.
    expect(rows).toEqual(['36 pistol', '40 pistol', '44 pistol', '48 pistol', '52 pistol', '56 pistol', '60 pistol', '64 pistol', '68 pistol', '72 pistol', '73 barexp']);
  });

  it('a press puts all the figures in with one bang; the next cocks the shotgun and moves on', () => {
    const { wi, heard } = listening();
    expect(heard(true)).toBe('barexp');
    expect(heard()).toBe('');
    expect(heard(true)).toBe('sgcock');
    expect(wi.screen).toBe('leaving');
  });
});
