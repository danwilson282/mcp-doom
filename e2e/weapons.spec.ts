import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { STATUS_BAR_COLOR } from '../src/core/render/debugViews';
import { loadFlats } from '../src/core/render/flats';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { loadColormap } from '../src/core/render/palette';
import { Renderer } from '../src/core/render/Renderer';
import { skyTextureNum } from '../src/core/render/sky';
import { initSprites } from '../src/core/render/sprites';
import { loadTextures } from '../src/core/render/textures';
import { setupFrame } from '../src/core/render/view';
import { type Player, playerSpritesView, S_NULL, states } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * The script both sides play from MAP01's start, standing still: a tic's
 * keys, for each tic. The pistol comes up (ready on tic 15), is fired on
 * tic 20 (Ctrl for one tic), and its shot and flash come 4 tics later; on
 * tic 40 the 1 key asks for the fist.
 */
const PRESS_FIRE = 20;
const PRESS_FIST = 40;
const keysAt = (tic: number): GameKeys => ({ ...noKeys(), fire: tic === PRESS_FIRE, weapon1: tic === PRESS_FIST });
/** After this many tics: the pistol ready; the shot's flash (the 5th tic from the press); the fist ready (31 tics after its press). */
const CHECKS = { ready: 20, flash: PRESS_FIRE + 5, fist: PRESS_FIST + 31 } as const;

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the weapon in hand on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** What the shell draws for the player: the world, then their weapon, lit by the muzzle flash. */
  function frameHash(level: ReturnType<typeof loadLevel>, player: Player): number {
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer!.renderFrame(level, setupFrame(player.mo, player.viewz), fb, {
      extralight: player.extralight,
      fixedcolormap: player.fixedcolormap,
      player: playerSpritesView(player),
    });
    return fb.hash();
  }

  /** The script in Node: each check's frame hash, weapon state, flash state, extralight and bullets. */
  function simulate() {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const player = game.player!;
    const builder = new TicCmdBuilder();
    const out: Record<string, { hash: number; weapon: string; flash: string | null; extralight: number; bullets: number }> = {};
    const last = Math.max(...Object.values(CHECKS));
    for (let tic = 0; tic <= last; tic++) {
      for (const [name, at] of Object.entries(CHECKS)) {
        if (at !== tic) continue;
        const [w, f] = player.psprites;
        out[name] = {
          hash: frameHash(level, player),
          weapon: states[w!.state]!.name,
          flash: f!.state === S_NULL ? null : states[f!.state]!.name,
          extralight: player.extralight,
          bullets: player.ammo[0]!,
        };
      }
      game.tick(builder.build(keysAt(tic)));
    }
    return out;
  }

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  /** Runs tics from `from` up to (not including) `to` in the browser, holding the script's keys. */
  async function play(page: Page, from: number, to: number): Promise<void> {
    for (let tic = from; tic < to; tic++) {
      const key = tic === PRESS_FIRE ? 'Control' : tic === PRESS_FIST ? 'Digit1' : null;
      if (key) await page.keyboard.down(key);
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
      if (key) await page.keyboard.up(key);
    }
  }

  test('core: the pistol comes up, fires with a flash and a bullet spent, then the 1 key swaps it for the fist', () => {
    const run = simulate();
    console.log(Object.entries(run).map(([name, r]) => `${name.padEnd(6)} ${r.weapon.padEnd(12)} flash ${String(r.flash).padEnd(14)} extralight ${r.extralight}  bullets ${r.bullets}`).join('\n'));
    expect(run.ready).toMatchObject({ weapon: 'S_PISTOL', flash: null, extralight: 0, bullets: 50 });
    expect(run.flash).toMatchObject({ weapon: 'S_PISTOL2', flash: 'S_PISTOLFLASH', extralight: 1, bullets: 49 });
    expect(run.fist).toMatchObject({ weapon: 'S_PUNCH', flash: null, extralight: 0, bullets: 49 });
    expect(new Set(Object.values(run).map((r) => r.hash)).size).toBe(3); // three different pictures
  });

  test('the browser shows the same frames as core: the pistol, its muzzle flash, and the fist; screenshots for the notes', async ({ page }) => {
    const run = simulate();
    await open(page);
    const hash = () => page.evaluate(() => window.__mcpDoom!.framebufferHash());

    await play(page, 0, CHECKS.ready);
    expect(await hash()).toBe(run.ready!.hash);
    expect((await page.evaluate(() => window.__mcpDoom!.psprites()))!.map((p) => p.state)).toEqual(['S_PISTOL', null]);
    await expect(page.locator('#tics')).toContainText('in hand   pistol');
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/42a-pistol.png', style: HIDE_OVERLAYS });

    await play(page, CHECKS.ready, CHECKS.flash);
    expect(await hash()).toBe(run.flash!.hash);
    expect((await page.evaluate(() => window.__mcpDoom!.psprites()))!.map((p) => p.state)).toEqual(['S_PISTOL2', 'S_PISTOLFLASH']);
    await expect(page.locator('#tics')).toContainText('bullets 49/200');
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/42a-pistol-flash.png', style: HIDE_OVERLAYS });

    await play(page, CHECKS.flash, PRESS_FIST + 1);
    await expect(page.locator('#tics')).toContainText('in hand   pistol → fist');
    await play(page, PRESS_FIST + 1, CHECKS.fist);
    expect(await hash()).toBe(run.fist!.hash);
    await expect(page.locator('#tics')).toContainText('in hand   fist');
  });

  test('?weapon=0 hides the weapon: the frame is core’s render of the world alone', async ({ page }) => {
    await page.goto('/?paused=1&hud=0&view=3d&weapon=0');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // Fresh tables, as at the shell's tic 0: simulate() may have animated the shared renderer's.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const fb = new Framebuffer();
    fb.clear(STATUS_BAR_COLOR);
    renderer!.renderFrame(level, setupFrame(game.player!.mo, game.player!.viewz), fb);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(fb.hash());
  });
});
