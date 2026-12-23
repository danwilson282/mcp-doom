import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Skill, SKILLS } from '../src/core/game/skill';
import { loadLevel } from '../src/core/map/Level';
import { FRACUNIT } from '../src/core/math/fixed';
import { Random } from '../src/core/math/random';
import { pointInSubsector } from '../src/core/render/bsp';
import { drawMobjOverlay, STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { placePlayer, thingLinks, VIEWHEIGHT } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { countMapThings, newWorld, spawnMapThings } from '../src/core/sim/spawn';
import { spawnSpecials } from '../src/core/sim/specials/specials';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/**
 * MAP01, in the hall south of the big room, facing north-east: the view
 * where the skills differ most (found by trying every 48 units and 45°).
 * Ultra-Violence adds soldiers here that Easy doesn't have.
 */
const SPOT = { x: 992, y: -532, angle: 0x20000000 };

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('map things as mobjs, per skill, on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same frame in Node, with the overlay: what the shell must show at `skill`, and what spawned. */
  function simulate(skill: Skill) {
    const level = loadLevel(wad!, 'MAP01');
    const world = newWorld(level, skill, new Random());
    spawnMapThings(world);
    spawnSpecials(world); // as Game#loadLevel does: since Lesson 39b, MAP01's 17 lights are thinkers too
    const player = { x: SPOT.x * FRACUNIT, y: SPOT.y * FRACUNIT, angle: SPOT.angle };
    // What setPlayer does: the player's body (Lesson 35b) moves to SPOT.
    placePlayer(level, world.players[0]!, player.x, player.y, player.angle);
    const view = setupFrame(player, pointInSubsector(level, player.x, player.y).sector.floorheight + VIEWHEIGHT);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    const { vissprites } = renderer!.renderFrame(level, view, fb);
    const counts = SKILLS.map((s) => countMapThings(level.things, s));
    drawMobjOverlay(fb, renderer!.tables.viewheight, skill, counts, world.thinkers.size, thingLinks(level, world.players[0]!.mo));
    return { hash: fb.hash(), vissprites, thinkers: world.thinkers.size, kills: world.totalkills, items: world.totalitems, secrets: world.totalsecret };
  }

  /** Opens the shell paused on the 3D view at `skill` with the overlay on, standing at SPOT. */
  async function open(page: Page, skill: Skill): Promise<void> {
    await page.goto(`/?paused=1&hud=0&view=3d&weapon=0&mobjs=1&skill=${skill + 1}`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), SPOT);
  }

  test('at every skill the shell spawns what core does, and draws the same frame and counts', async ({ page }) => {
    const seen = [];
    for (const skill of SKILLS) {
      await open(page, skill);
      const expected = simulate(skill);
      expect(await page.evaluate(() => window.__mcpDoom!.world())).toEqual({
        skill,
        thinkers: expected.thinkers,
        totalkills: expected.kills,
        totalitems: expected.items,
        totalsecret: expected.secrets,
        secretcount: 0,
      });
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);
      seen.push([skill + 1, expected.thinkers, expected.vissprites]);
      // (Lesson 35a's screenshots, 35a-hall-skill{1,4}.png, aren't re-saved:
      // since Lesson 35b the overlay also shows the player's lists.)
    }
    console.log(['skill  thinkers  vissprites in the hall', ...seen.map((r) => r.map((n) => String(n).padStart(5)).join('  '))].join('\n'));
    // Since Lesson 35b each thinker count includes the player's body; it stands at the eye, so it isn't drawn.
    // Since Lesson 39b they include MAP01's 17 light thinkers.
    expect(seen.map(([, thinkers, vissprites]) => [thinkers, vissprites])).toEqual([
      [133, 18],
      [133, 18],
      [139, 20],
      [146, 24],
      [146, 24],
    ]);
  });

  test('K steps to the next skill and reloads the map; N toggles the overlay', async ({ page }) => {
    await open(page, 2);
    await page.keyboard.press('KeyK');
    expect(await page.evaluate(() => window.__mcpDoom!.world()?.skill)).toBe(3);
    await page.keyboard.press('KeyK');
    await page.keyboard.press('KeyK');
    expect(await page.evaluate(() => window.__mcpDoom!.world()?.skill)).toBe(0); // wraps after Nightmare
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), SPOT);
    const withOverlay = await page.evaluate(() => window.__mcpDoom!.framebufferHash());
    expect(withOverlay).toBe(simulate(0).hash);
    await page.keyboard.press('KeyN');
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).not.toBe(withOverlay);
  });
});
