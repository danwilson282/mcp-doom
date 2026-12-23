import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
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
import { Mobj, monsterStatus, type MonsterStatus, placePlayer, type Player, playerSpritesView, states } from '../src/core/sim';
import { sprnames } from '../src/core/sim/info';
import { initPicAnimation } from '../src/core/sim/specials/animations';
import { Wad } from '../src/core/wad/Wad';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * MAP23, medium skill. The player stands at (1016, 2224), among monsters
 * that see them, and does nothing. In the crossfire a shotgunner is killed
 * (tic 95). An arch-vile walking by finds the body, stops, and raises it.
 * The numbers are tics run:
 *
 * - 135: the shotgunner lies dead, and the arch-vile is on the last frame of
 *   a fire attack;
 * - 136: walking again, its first step would touch the body: it starts healing;
 * - 150: halfway: the body is getting up;
 * - 165: the shotgunner is on its feet and walking.
 *
 * At tic 136 the player is moved to `CAMERA` (the hook's debug teleport), to
 * see the two side by side for the pictures.
 */
const SPOT = { x: 1016, y: 2224, angle: 0x48000000 };
/** Where the two in the scene start on the map. */
const VILE = { x: 840, y: 2208 };
const SHOTGUY = { x: 928, y: 2432 };
const CAMERA = { x: 850, y: 2390, angle: 0xeec00000 };
const CHECKS = { dead: 135, found: 136, rising: 150, risen: 165 } as const;
type CheckName = keyof typeof CHECKS;
/** The checks worth a picture for the lesson notes. */
const PICTURES: readonly CheckName[] = ['found', 'rising', 'risen'];

interface Check {
  hash: number;
  monsters: MonsterStatus[];
  health: number;
  killcount: number;
  vile: Shown;
  shotguy: Shown;
}
interface Shown {
  health: number;
  state: string;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('an arch-vile raises the dead on MAP23', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP23');
  if (renderer && wad) renderer.sprites = initSprites(wad, sprnames);

  /** What the shell draws for the player: the world, then the weapon in hand. */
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
    const level = loadLevel(wad!, 'MAP23');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core, from fresh tables.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const player = game.player!;
    placePlayer(level, player, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle);
    const things = (): Mobj[] => [...game.world!.thinkers].filter((t): t is Mobj => t instanceof Mobj);
    const stateOf = (mo: Mobj): string => states[mo.state]!.name;
    const shown = (mo: Mobj): Shown => ({ health: mo.health, state: stateOf(mo) });
    const out = {} as Record<CheckName, Check>;
    const builder = new TicCmdBuilder();
    const at = ({ x, y }: { x: number; y: number }): Mobj => things().find((mo) => mo.x === x * FRACUNIT && mo.y === y * FRACUNIT)!;
    const vile = at(VILE);
    const shotguy = at(SHOTGUY);
    for (let tic = 0; tic <= CHECKS.risen; tic++) {
      if (tic === CHECKS.found) placePlayer(level, player, CAMERA.x * FRACUNIT, CAMERA.y * FRACUNIT, CAMERA.angle);
      for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
        if (when !== tic) continue;
        out[name] = {
          hash: frameHash(level, player),
          monsters: monsterStatus(game.world!.thinkers),
          health: player.health,
          killcount: player.killcount,
          vile: shown(vile),
          shotguy: shown(shotguy),
        };
      }
      game.tick(builder.build(noKeys()));
    }
    return out;
  }

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d&map=MAP23');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [SPOT.x, SPOT.y, SPOT.angle] as const);
  }

  test('core: a body, a healer, and the dead walk', () => {
    const run = simulate();
    const show = (m: Shown): string => `${m.state.padEnd(14)} hp ${String(m.health).padStart(3)}`;
    console.log(Object.entries(run).map(([name, c]) => `${String(CHECKS[name as CheckName]).padStart(3)} ${name.padEnd(6)}  arch-vile ${show(c.vile)}  shotgunner ${show(c.shotguy)}`).join('\n'));
    expect(run.dead.shotguy.health).toBeLessThanOrEqual(0);
    expect(run.dead.shotguy.state).toBe('S_SPOS_DIE5');
    expect(run.dead.vile.state).toBe('S_VILE_ATK11');
    expect(run.found.vile.state).toBe('S_VILE_HEAL1');
    expect(run.found.shotguy).toEqual({ health: 30, state: 'S_SPOS_RAISE1' });
    expect(run.rising.shotguy.state).toMatch(/^S_SPOS_RAISE/);
    expect(run.risen.shotguy.state).toMatch(/^S_SPOS_RUN/);
    // Back among the living, in the same place in the thinker list.
    expect(run.found.monsters.length).toBe(run.dead.monsters.length + 1);
  });

  test('the browser shows the same resurrection', async ({ page }) => {
    const run = simulate();
    await open(page);
    let tic = 0;
    for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), when - tic);
      tic = when;
      if (name === 'found') await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [CAMERA.x, CAMERA.y, CAMERA.angle] as const);
      expect(await page.evaluate(() => window.__mcpDoom!.monsters()), name).toEqual(run[name].monsters);
      expect(await page.evaluate(() => window.__mcpDoom!.stats()), name).toMatchObject({ health: run[name].health, killcount: run[name].killcount });
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      // The player has just been hit: without the red flash (Lesson 47), so the picture is readable.
      if (PICTURES.includes(name)) await page.evaluate(() => window.__mcpDoom!.setPalette(0));
      if (PICTURES.includes(name)) await page.locator('canvas').screenshot({ path: `docs/lessons/img/46d-archvile-${name}.png`, style: HIDE_OVERLAYS });
    }
  });
});
