import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { ANG45, ANG90 } from '../src/core/math/angle';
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
 * MAP01, medium skill. The player stands at (1168, 784) in the upper room,
 * facing north-west, and does nothing. A shotgunner and a zombie come at
 * them. The numbers are tics run:
 *
 * - 113: the zombie fires at the player; the shotgunner has walked into the
 *   way, takes the bullet and turns on the zombie;
 * - 165: the shotgunner fires back, and the zombie turns on them;
 * - 224: the zombie's next shot kills the shotgunner;
 * - 240: its enemy dead, the zombie goes back to hunting the player.
 */
const SPOT = { x: 1168, y: 784, angle: ANG90 + ANG45 + 0x4000000 };
const CHECKS = { before: 112, stray: 113, fight: 221, kill: 224, over: 245 } as const;
type CheckName = keyof typeof CHECKS;
/** The checks worth a picture for the lesson notes. */
const PICTURES: readonly CheckName[] = ['fight', 'kill'];

interface Check {
  hash: number;
  monsters: MonsterStatus[];
  health: number;
  killcount: number;
  /** The two in the fight: health, state, and who each is after. */
  zombie: Fighter;
  shotguy: Fighter;
}
interface Fighter {
  health: number;
  state: string;
  target: string | null;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('a stray shot starts a fight on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;
  const renderer = wad ? new Renderer(undefined, loadTextures(wad), loadColormap(wad.getLump('COLORMAP')), loadFlats(wad)) : null;
  if (renderer?.textures) renderer.skytexture = skyTextureNum(renderer.textures, 'MAP01');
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
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    // The shell animates walls and floors (Lesson 39a): so does core, from fresh tables.
    game.pics = initPicAnimation(renderer!.textures, renderer!.flats);
    renderer!.translation = game.pics.translation;
    game.loadLevel(level);
    const player = game.player!;
    placePlayer(level, player, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle);
    const at = (x: number, y: number): Mobj => [...game.world!.thinkers].find((t): t is Mobj => t instanceof Mobj && t.x === x * FRACUNIT && t.y === y * FRACUNIT)!;
    const zombie = at(912, 784);
    const shotguy = at(1208, 680);
    const fighter = (mo: Mobj): Fighter => ({ health: mo.health, state: states[mo.state]!.name, target: mo.target?.info.name ?? null });
    const out = {} as Record<CheckName, Check>;
    const builder = new TicCmdBuilder();
    for (let tic = 0; tic <= CHECKS.over; tic++) {
      for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
        if (when !== tic) continue;
        out[name] = {
          hash: frameHash(level, player),
          monsters: monsterStatus(game.world!.thinkers),
          health: player.health,
          killcount: player.killcount,
          zombie: fighter(zombie),
          shotguy: fighter(shotguy),
        };
      }
      game.tick(builder.build(noKeys()));
    }
    return out;
  }

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&view=3d');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate(([x, y, angle]) => window.__mcpDoom!.setPlayer(x, y, angle), [SPOT.x, SPOT.y, SPOT.angle] as const);
  }

  test('core: the stray shot, the fight, the kill, and back to the player', () => {
    const run = simulate();
    const show = (f: Fighter): string => `${f.state.padEnd(12)} hp ${String(f.health).padStart(2)} → ${f.target}`;
    console.log(Object.entries(run).map(([name, c]) => `${String(CHECKS[name as CheckName]).padStart(3)} ${name.padEnd(6)}  zombie ${show(c.zombie).padEnd(34)}  shotgunner ${show(c.shotguy)}`).join('\n'));
    expect(run.before.shotguy).toMatchObject({ health: 30, target: 'MT_PLAYER' });
    expect(run.stray.shotguy).toEqual({ health: 15, state: 'S_SPOS_PAIN', target: 'MT_POSSESSED' });
    expect(run.stray.zombie).toEqual({ health: 20, state: 'S_POSS_ATK2', target: 'MT_PLAYER' });
    expect(run.fight.zombie).toMatchObject({ health: 8, target: 'MT_SHOTGUY' });
    expect(run.fight.shotguy).toMatchObject({ health: 15, target: 'MT_POSSESSED' });
    expect(run.fight.killcount).toBe(0);
    expect(run.kill.shotguy).toMatchObject({ health: 0, state: 'S_SPOS_DIE1' });
    expect(run.kill.killcount).toBe(1); // the zombie's kill, counted for player 1
    expect(run.over.zombie).toMatchObject({ health: 8, target: 'MT_PLAYER' });
  });

  test('the browser shows the same fight', async ({ page }) => {
    const run = simulate();
    await open(page);
    let tic = 0;
    for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), when - tic);
      tic = when;
      expect(await page.evaluate(() => window.__mcpDoom!.monsters()), name).toEqual(run[name].monsters);
      expect(await page.evaluate(() => window.__mcpDoom!.stats()), name).toMatchObject({ health: run[name].health, killcount: run[name].killcount });
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      if (PICTURES.includes(name)) await page.locator('canvas').screenshot({ path: `docs/lessons/img/46c-infighting-${name}.png`, style: HIDE_OVERLAYS });
    }
  });
});
