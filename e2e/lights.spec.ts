import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game } from '../src/core/game';
import { emptyTicCmd } from '../src/core/game/ticcmd';
import { loadLevel } from '../src/core/map/Level';
import { ANG45, ANG90, ANG270 } from '../src/core/math/angle';
import { FRACUNIT } from '../src/core/math/fixed';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { placePlayer } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * Where to stand, what to watch and when:
 * - `strobe`: in the room ringed by sector 13 (special 13, synced fast
 *   strobe), facing its north-west corner. Dark (128) for tics 1–15, bright
 *   (255) on tic 16.
 * - `glow`: on the ledge over the pit, sector 151 (special 8), facing
 *   south. 168 after 1 tic, down to 136 by tic 5, and back up to 168 by tic 11.
 */
const SPOTS = {
  strobe: { x: 440, y: 120, angle: ANG90 + ANG45, sector: 13, checks: [15, 16] },
  glow: { x: 256, y: -296, angle: ANG270, sector: 151, checks: [1, 5] },
} as const;
type Spot = (typeof SPOTS)[keyof typeof SPOTS];

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('light effects on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const textures = wad ? loadTextures(wad) : null;
  const flats = wad ? loadFlats(wad) : null;
  const renderer = wad ? new Renderer(undefined, textures, loadColormap(wad.getLump('COLORMAP')), flats) : null;
  if (renderer && textures) renderer.skytexture = skyTextureNum(textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** The same tics in Node, standing still at `spot`: the watched sector's light and the frame hash at each check. */
  function simulate(spot: Spot): { light: number; hash: number }[] {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.pics = initPicAnimation(textures, flats); // what the shell does when the WAD loads
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    placePlayer(level, game.player!, spot.x * FRACUNIT, spot.y * FRACUNIT, spot.angle); // what setPlayer does
    const seen: { light: number; hash: number }[] = [];
    for (let tic = 1; tic <= spot.checks.at(-1)!; tic++) {
      game.tick(emptyTicCmd());
      if ((spot.checks as readonly number[]).includes(tic)) {
        const fb = new Framebuffer();
        fb.clear(STATUS_BAR_COLOR);
        renderer!.renderFrame(level, setupFrame(game.player!.mo, game.player!.viewz), fb);
        seen.push({ light: level.sectors[spot.sector]!.lightlevel, hash: fb.hash() });
      }
    }
    return seen;
  }

  async function openAt(page: Page, spot: Spot): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate((a) => window.__mcpDoom!.setPlayer(a.x, a.y, a.angle), spot);
  }

  test('core: the watched sector’s light changes between the checks, and so does the view', () => {
    const lines: string[] = [];
    for (const [name, spot] of Object.entries(SPOTS)) {
      const seen = simulate(spot);
      lines.push(`${name} (sector ${spot.sector})  ${seen.map((s, i) => `tic ${spot.checks[i]}: light ${s.light} hash ${s.hash}`).join('  ')}`);
      expect(seen[0]!.light).not.toBe(seen[1]!.light);
      expect(seen[0]!.hash).not.toBe(seen[1]!.hash);
    }
    console.log(lines.join('\n'));
    expect(simulate(SPOTS.strobe).map((s) => s.light)).toEqual([128, 255]);
    expect(simulate(SPOTS.glow).map((s) => s.light)).toEqual([168, 136]);
  });

  for (const [name, spot] of Object.entries(SPOTS)) {
    test(`the browser shows core’s frames: ${name}`, async ({ page }) => {
      const seen = simulate(spot);
      await openAt(page, spot);
      let at = 0;
      for (const [i, tic] of spot.checks.entries()) {
        await page.evaluate((n) => window.__mcpDoom!.runTics(n), tic - at);
        at = tic;
        expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(seen[i]!.hash);
        await page.locator('canvas').screenshot({ path: `docs/lessons/img/39b-${name}-tic${tic}.png`, style: HIDE_OVERLAYS });
      }
    });
  }
});
