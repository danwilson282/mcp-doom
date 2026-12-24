import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../test/helpers/describeIfWad';
import { specRun } from '../../test/helpers/specRun';
import { TWO_ROOM_MAP } from '../../test/helpers/twoRoomMap';
import { emptyTicCmd, sk_medium } from '../core/game';
import { ML_MAPPED } from '../core/map';
import { BACKGROUND, WALLCOLORS, WHITE } from '../core/ui/automap';
import { MAP_PICTURE, SMALL } from './config/pictures';
import { HeadlessGame } from './HeadlessGame';
import { loadoutFor } from './loadout';
import { drawnEveryTic, mapPicture, type Picture, screenshot, shrink } from './pictures';
import { Run } from './run';
import { slipToCmds } from './slip';

/** Black, white, and mid grey. */
const PALETTE = new Uint8Array(768);
PALETTE.set([255, 255, 255, 128, 128, 128], 3);

describe('shrink', () => {
  const picture = (width: number, height: number, ...pixels: number[]): Picture => ({ width, height, pixels: Uint8Array.from(pixels), palette: PALETTE });

  it('blends each block into the nearest colour there is', () => {
    // Left block all white; right block half black, half white: grey.
    expect(shrink(picture(4, 2, 1, 1, 0, 1, 1, 1, 1, 0), 2)).toEqual(picture(2, 1, 1, 2));
  });

  it('by one, is the same picture', () => {
    expect(shrink(picture(2, 1, 0, 1), 1)).toEqual(picture(2, 1, 0, 1));
  });
});

describe('mapPicture', () => {
  const game = () => specRun({ ...TWO_ROOM_MAP, things: [{ x: 64, y: 64, angle: 90, type: 1 }] }, loadoutFor('MAP01', sk_medium)).game;
  const colours = ({ pixels }: Picture): number[] => [...new Set(pixels)].sort((a, b) => a - b);

  it('before anything has been seen, only the arrow', () => {
    const { picture, across } = mapPicture(game(), PALETTE);
    expect(picture).toMatchObject(MAP_PICTURE);
    expect(colours(picture)).toEqual(expect.arrayContaining([BACKGROUND, WHITE]));
    expect(colours(picture)).not.toContain(WALLCOLORS);
    expect(across).toBeGreaterThan(0);
  });

  it('a wall once it’s been seen, and it always fits', () => {
    const seen = game();
    const wall = seen.level!.lines.find((line) => !line.backsector)!;
    wall.flags |= ML_MAPPED;
    const { picture } = mapPicture(seen, PALETTE);
    expect(colours(picture)).toContain(WALLCOLORS);
    const { width, height, pixels } = picture;
    const edge = [...pixels].filter((_, i) => i % width === 0 || i % width === width - 1 || i < width || i >= width * (height - 1));
    expect(new Set(edge)).toEqual(new Set([BACKGROUND])); // nothing runs off the side
  });

  it('is as close as it can be: more seen, further away', () => {
    const seen = game();
    const near = mapPicture(seen, PALETTE).across;
    for (const line of seen.level!.lines) line.flags |= ML_MAPPED;
    expect(mapPicture(seen, PALETTE).across).toBeGreaterThanOrEqual(near);
  });
});

describeIfWad('freedoom2.wad', 'pictures of a real run', (path) => {
  const wad = new Uint8Array(readFileSync(path)).buffer;
  const start = (map = 'MAP01') => new HeadlessGame({ wad, map, skill: sk_medium, loadout: loadoutFor(map, sk_medium) });
  const seenLines = ({ game }: HeadlessGame): number[] => game.level!.lines.flatMap((line, i) => (line.flags & ML_MAPPED ? [i] : []));
  // Past a door, a look round, and back: what's seen on the way isn't in view at the end.
  const SLIPS = ['forward 30', 'forward 30', 'use, wait 30', 'forward 40', 'left 180, forward 20'];
  const cmds = SLIPS.flatMap(slipToCmds);

  it('drawn every tic, it remembers what it ran past; drawn once, it doesn’t', () => {
    const every = start();
    const once = start();
    const run = new Run(drawnEveryTic(every));
    for (const cmd of cmds) {
      run.tick(cmd);
      once.tick(cmd);
    }
    once.screen();
    expect(seenLines(every)).toEqual(expect.arrayContaining(seenLines(once)));
    expect(seenLines(every).length).toBeGreaterThan(seenLines(once).length);
    expect(every.hash()).toBe(once.hash()); // drawing is only looking
  });

  it('a new attempt starts with a clean map, and its first view on it', () => {
    const headless = start();
    const playable = drawnEveryTic(headless);
    const first = seenLines(headless);
    expect(first.length).toBeGreaterThan(0);
    for (const cmd of cmds) playable.tick(cmd);
    playable.restart();
    expect(seenLines(headless)).toEqual(first);
  });

  it('asking changes nothing in the sim', () => {
    const asked = start();
    const left = start();
    for (const cmd of cmds) {
      screenshot(asked, 'original');
      screenshot(asked, 'small');
      mapPicture(asked.game, screenshot(asked, 'original').palette);
      asked.tick(cmd);
      left.tick(cmd);
    }
    expect(asked.hash()).toBe(left.hash());
  });

  it('the screenshot is the screen, or a smaller one', () => {
    const headless = start();
    headless.step(emptyTicCmd());
    const original = screenshot(headless, 'original');
    expect(original).toMatchObject({ width: 320, height: 200 });
    expect(original.pixels).toEqual(headless.screen().framebuffer.pixels);
    expect(original.pixels).not.toBe(headless.screen().framebuffer.pixels); // a copy: the next look won't draw over it
    expect(screenshot(headless, 'small')).toMatchObject({ width: 320 / SMALL, height: 200 / SMALL });
  });
});
