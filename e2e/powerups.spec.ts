import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel, type Level } from '../src/core/map/Level';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { givePower, INVERSECOLORMAP, type Player, pw_allmap, pw_infrared, pw_invulnerability } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { createAutomapView, drawAutomap, zoomOutFull } from '../src/core/ui/automap';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('power-ups you can see, on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad
    ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad))
    : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** MAP01 from the player 1 start, in Node. */
  function start(): { level: Level; game: Game; player: Player; tic: () => void; frame: () => number } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // What the shell does when the WAD loads: the animated walls and floors run with the tics.
    game.pics = initPicAnimation(renderer!.textures!, renderer!.flats!);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const player = game.player!;
    const builder = new TicCmdBuilder();
    const tic = () => game.tick(builder.build(noKeys()));
    const frame = () => {
      const fb = new Framebuffer();
      fb.clear(STATUS_BAR_COLOR);
      renderer!.renderFrame(level, setupFrame(player.mo, player.viewz), fb, { fixedcolormap: player.fixedcolormap });
      return fb.hash();
    };
    return { level, game, player, tic, frame };
  }

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0&map=MAP01');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
  }

  const hash = (page: Page) => page.evaluate(() => window.__mcpDoom!.framebufferHash());
  const shot = (page: Page, what: string) =>
    page.locator('canvas').screenshot({ path: `docs/lessons/img/40d-${what}.png`, style: HIDE_OVERLAYS });

  test('light amplification and invulnerability: the whole view through one colormap, as core draws it', async ({ page }) => {
    const sim = start();
    const normal = sim.frame();
    givePower(sim.player, pw_infrared);
    sim.tic();
    expect(sim.player.fixedcolormap).toBe(1);
    const goggles = sim.frame();
    givePower(sim.player, pw_invulnerability);
    sim.tic();
    expect(sim.player.fixedcolormap).toBe(INVERSECOLORMAP);
    const inverse = sim.frame();
    expect(new Set([normal, goggles, inverse]).size).toBe(3);

    await open(page);
    expect(await hash(page)).toBe(normal);
    await shot(page, 'normal');

    await page.evaluate((p) => window.__mcpDoom!.givePower(p), pw_infrared);
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    expect(await page.evaluate(() => window.__mcpDoom!.stats()!.fixedcolormap)).toBe(1);
    expect(await hash(page)).toBe(goggles);
    await shot(page, 'light-amp');

    await page.evaluate((p) => window.__mcpDoom!.givePower(p), pw_invulnerability);
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    expect(await page.evaluate(() => window.__mcpDoom!.stats()!.fixedcolormap)).toBe(INVERSECOLORMAP);
    expect(await hash(page)).toBe(inverse);
    await shot(page, 'invulnerability');
  });

  test('the computer map: with cheating off, the lines seen in colour and the rest of the level in grey', async ({ page }) => {
    // In Node: one look round from the start marks what it sees (ML_MAPPED).
    const sim = start();
    sim.frame();
    const automap = (allmap: boolean) => {
      const view = createAutomapView(sim.level, 320, 200);
      zoomOutFull(view);
      const fb = new Framebuffer();
      drawAutomap(fb, sim.level, view, sim.player.mo, false, allmap);
      return fb.hash();
    };
    const seen = automap(false);
    givePower(sim.player, pw_allmap);
    const all = automap(true);
    expect(all).not.toBe(seen);

    await open(page); // the 3D view at the start: the same lines marked
    await page.evaluate(() => window.__mcpDoom!.setView('automap'));
    await page.evaluate(() => window.__mcpDoom!.setAutomapReveal(false));
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.keyboard.press('Digit0'); // the whole map
    expect(await hash(page)).toBe(seen);
    await shot(page, 'automap-seen');

    await page.evaluate((p) => window.__mcpDoom!.givePower(p), pw_allmap);
    expect(await page.evaluate((p) => window.__mcpDoom!.stats()!.powers[p], pw_allmap)).toBe(1);
    expect(await hash(page)).toBe(all);
    await shot(page, 'computer-map');
  });
});
