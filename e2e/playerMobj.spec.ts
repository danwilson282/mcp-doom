import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { SKILLS } from '../src/core/game/skill';
import { loadLevel } from '../src/core/map/Level';
import { FRACUNIT } from '../src/core/math/fixed';
import { drawMobjOverlay, STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { countMapThings, placePlayer, type ThingLinks, thingLinks } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/** Lesson 34's stairs: west of them in the start room, facing east, down the 16-unit steps. */
const TOP = { x: -96, y: -128, angle: 0 };
/** Walking east this long goes down all three steps: four sectors, three blocks. */
const TICS = 45;
/** Halfway down: on the second step (sector 9), in the third block. */
const MIDWAY = 37;

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the player as a mobj on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /**
   * The same walk in Node: where the player's mobj is filed before each tic
   * and after the last, and the frame (with the overlay) after `frameAt` tics.
   */
  function simulate(frameAt: number): { links: ThingLinks[]; hash: number } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    placePlayer(level, game.player!, TOP.x * FRACUNIT, TOP.y * FRACUNIT, TOP.angle); // what setPlayer does
    const builder = new TicCmdBuilder();
    const links = [thingLinks(level, game.player!.mo)];
    let hash = 0;
    for (let tic = 0; tic <= TICS; tic++) {
      if (tic === frameAt) {
        const fb = new Framebuffer();
        fb.clear(STATUS_BAR_COLOR);
        renderer!.renderFrame(level, setupFrame(game.player!.mo, game.player!.viewz), fb);
        const counts = SKILLS.map((s) => countMapThings(level.things, s));
        drawMobjOverlay(fb, renderer!.tables.viewheight, game.skill, counts, game.world!.thinkers.size, links.at(-1));
        hash = fb.hash();
      }
      if (tic === TICS) break;
      game.tick(builder.build({ ...noKeys(), forward: true }));
      links.push(thingLinks(level, game.player!.mo));
    }
    return { links, hash };
  }

  async function openAtTop(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0&mobjs=1');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), TOP);
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  test('walking down the stairs moves the player’s mobj from sector list to sector list, as core does', async ({ page }) => {
    const expected = simulate(-1).links;
    // Core first: four sectors (the start room, then each step) and three blocks.
    const changes = (key: (l: ThingLinks) => string) => expected.map(key).filter((k, i, all) => k !== all[i - 1]);
    expect(changes((l) => String(l.sector))).toEqual(['0', '8', '9', '10']);
    expect(changes((l) => `${l.block?.bx}/${l.block?.by}`)).toEqual(['1/13', '2/13', '3/13']);
    // In the start room it shares the list with two other things; on the stairs it's alone.
    expect(expected[0]!.sectorThings).toBe(3);
    expect(expected.at(-1)!.sectorThings).toBe(1);

    await openAtTop(page);
    const seen = [(await page.evaluate(() => window.__mcpDoom!.playerLinks()))!];
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/35b-stairs-top.png', style: HIDE_OVERLAYS });
    await page.keyboard.down('ArrowUp');
    for (let tic = 1; tic <= TICS; tic++) {
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
      seen.push((await page.evaluate(() => window.__mcpDoom!.playerLinks()))!);
      if (tic === MIDWAY) {
        await page.locator('canvas').screenshot({ path: 'docs/lessons/img/35b-stairs-midway.png', style: HIDE_OVERLAYS });
      }
    }
    await page.keyboard.up('ArrowUp');

    console.log(
      'tic  sector  in list  block   in list\n' +
        seen
          .map((l, tic) => [tic, l.sector, l.sectorThings, `${l.block?.bx}/${l.block?.by}`, l.blockThings])
          .filter((row, i, all) => i === 0 || row[1] !== all[i - 1]![1] || row[3] !== all[i - 1]![3])
          .map((row) => row.map((v, j) => String(v).padEnd(j === 0 ? 5 : 8)).join(''))
          .join('\n'),
    );
    expect(seen).toEqual(expected);
  });

  test('the frame and the overlay match core at the top of the stairs and halfway down', async ({ page }) => {
    await openAtTop(page);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(0).hash);
    await page.keyboard.down('ArrowUp');
    await page.evaluate((n) => window.__mcpDoom!.runTics(n), MIDWAY);
    await page.keyboard.up('ArrowUp');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(simulate(MIDWAY).hash);
  });
});
