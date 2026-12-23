import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { ANG270 } from '../src/core/math/angle';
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
 * MAP01, medium skill. The player stands at (1328, −48) facing south, down
 * the room to the imp at (1328, −432), and does nothing. The imp sees them,
 * wakes, and on tic 54 throws a fireball (MT_TROOPSHOT, 10 units a tic).
 * It crosses about 350 units of floor and bursts on the player on tic 91:
 * 21 damage, so 79 health. Each check reads the world before that tic runs.
 */
const SPOT = { x: 1328, y: -48, angle: ANG270 };
const IMP = { x: 1328, y: -432 };
const CHECKS = { flying: 80, burst: 93 } as const;
type CheckName = keyof typeof CHECKS;

interface Check {
  hash: number;
  monsters: MonsterStatus[];
  health: number;
  /** The imp's fireball: where it is (whole units) and its state, or null. */
  ball: { x: number; y: number; state: string } | null;
}

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('an imp throws a fireball on MAP01', () => {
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
    const imp = [...game.world!.thinkers].find((t): t is Mobj => t instanceof Mobj && t.x === IMP.x * FRACUNIT && t.y === IMP.y * FRACUNIT)!;
    const out = {} as Record<CheckName, Check>;
    const builder = new TicCmdBuilder();
    for (let tic = 0; tic <= CHECKS.burst; tic++) {
      for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
        if (when !== tic) continue;
        const ball = [...game.world!.thinkers].find((t): t is Mobj => t instanceof Mobj && !t.removed && t.info.name === 'MT_TROOPSHOT' && t.target === imp);
        out[name] = {
          hash: frameHash(level, player),
          monsters: monsterStatus(game.world!.thinkers),
          health: player.health,
          ball: ball ? { x: Math.round(ball.x / FRACUNIT), y: Math.round(ball.y / FRACUNIT), state: states[ball.state]!.name } : null,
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

  test('core: the fireball flies down the room and bursts on the player', () => {
    const run = simulate();
    console.log(Object.entries(run).map(([name, c]) => `${name.padEnd(6)} ball ${JSON.stringify(c.ball)}  health ${c.health}`).join('\n'));
    expect(run.flying.ball).toEqual({ x: 1336, y: -183, state: 'S_TBALL2' });
    expect(run.flying.health).toBe(100);
    expect(run.burst.ball?.state).toBe('S_TBALLX1');
    expect(run.burst.health).toBe(79);
  });

  test('the browser shows the same flight, burst and damage', async ({ page }) => {
    const run = simulate();
    await open(page);
    let tic = 0;
    for (const [name, when] of Object.entries(CHECKS) as [CheckName, number][]) {
      await page.evaluate((n) => window.__mcpDoom!.runTics(n), when - tic);
      tic = when;
      expect(await page.evaluate(() => window.__mcpDoom!.monsters()), name).toEqual(run[name].monsters);
      expect(await page.evaluate(() => window.__mcpDoom!.stats()?.health), name).toBe(run[name].health);
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash()), name).toBe(run[name].hash);
      await page.locator('canvas').screenshot({ path: `docs/lessons/img/46b-fireball-${name}.png`, style: HIDE_OVERLAYS });
    }
  });
});
