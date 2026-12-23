import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, type GameKeys, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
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
import { placePlayer, type Player, playerSpritesView } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * freedoom2's MAP08: line 707, from (−632, −1152) to (−632, −1216), is the
 * west face of a shut door (sector 157: floor 20, ceiling 21), special 46
 * ("GR: shoot to open, stay open"), tagged to the door itself. We stand 96
 * units west of its middle, facing it (east), the pistol in hand.
 */
const MAP = 'MAP08';
const LINE = 707;
const DOOR_SECTOR = 157;
const AT = { x: -728, y: -1184, angle: 0 };

/**
 * The script, played in Node and in the browser: the pistol comes up (ready
 * on tic 15), fire is held for one tic on tic 20, and the shot goes off on
 * tic 24. The door then rises 2 units a tic towards 4 below the lowest
 * ceiling around it. Frames are compared at each check.
 */
const FIRE_ON = 20;
const CHECKS = { before: 22, opening: 38, open: 100 } as const;
type CheckName = keyof typeof CHECKS;

interface Check {
  hash: number;
  /** The door sector's ceiling, in map units. */
  door: number;
  /** The line's special: 46 stays (GR). */
  special: number;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('a gun-activated door on MAP08', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, MAP);
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** What the shell draws for the player: the world, then their weapon. */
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

  /** The script in Node: what each check sees. */
  function simulate(): Record<CheckName, Check> {
    const level = loadLevel(wad!, MAP);
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core, from fresh tables.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const player = game.player!;
    placePlayer(level, player, AT.x * FRACUNIT, AT.y * FRACUNIT, AT.angle);
    const builder = new TicCmdBuilder();
    const out: Partial<Record<CheckName, Check>> = {};
    for (let tic = 0; tic <= CHECKS.open; tic++) {
      for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
        if (when !== tic) continue;
        out[name] = { hash: frameHash(level, player), door: level.sectors[DOOR_SECTOR]!.ceilingheight / FRACUNIT, special: level.lines[LINE]!.special };
      }
      const keys: GameKeys = { ...noKeys(), fire: tic === FIRE_ON };
      game.tick(builder.build(keys));
    }
    return out as Record<CheckName, Check>;
  }

  async function open(page: Page): Promise<void> {
    await page.goto(`/?paused=1&hud=0&view=3d&map=${MAP}`);
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [AT.x, AT.y, AT.angle] as const);
    await page.locator('canvas').click(); // focus the page for the keyboard
  }

  /** Runs tics from `from` up to (not including) `to` in the browser, holding Ctrl on the firing tic. */
  async function play(page: Page, from: number, to: number): Promise<void> {
    for (let tic = from; tic < to; tic++) {
      if (tic === FIRE_ON) await page.keyboard.down('Control');
      else await page.keyboard.up('Control');
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
    }
    await page.keyboard.up('Control');
  }

  test('core: one pistol shot at the door opens it, and the GR line stays live', () => {
    const run = simulate();
    console.log(Object.entries(run).map(([name, r]) => `${name.padEnd(8)} door ceiling ${String(r.door).padStart(4)}  special ${r.special}`).join('\n'));
    expect(run.before).toMatchObject({ door: 21, special: 46 });
    expect(run.opening.door).toBeGreaterThan(21);
    expect(run.open.door).toBeGreaterThan(run.opening.door);
    expect(run.open.special).toBe(46);
  });

  test('the browser shows the same frames as core', async ({ page }) => {
    const run = simulate();
    await open(page);
    let tic = 0;
    for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
      await play(page, tic, when);
      tic = when;
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      if (name === 'before') await page.locator('canvas').screenshot({ path: 'docs/lessons/img/43c-gun-door-shut.png', style: HIDE_OVERLAYS });
      if (name === 'opening') await page.locator('canvas').screenshot({ path: 'docs/lessons/img/43c-gun-door-opening.png', style: HIDE_OVERLAYS });
    }
  });
});
