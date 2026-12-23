import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Game, noKeys, TicCmdBuilder } from '../src/core/game';
import { loadLevel } from '../src/core/map/Level';
import { FRACUNIT } from '../src/core/math/fixed';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { placePlayer } from '../src/core/sim';
import {
  automapTicker,
  createAutomapView,
  drawAutomap,
  M_ZOOMIN,
  toggleTraceOverlay,
  traceAhead,
} from '../src/core/ui/automap';
import { Wad } from '../src/core/wad/Wad';
import type { TraceHit } from '../src/platform/browser/debugHook'; // also types window.__mcpDoom

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');
const hasFreedoom2 = existsSync(FREEDOOM2);

/** Screenshots hide the HTML overlays: their text depends on which WADs you have. */
const HIDE_OVERLAYS = '#status, #controls, #tics { visibility: hidden; }';

/**
 * In MAP01's armour-bonus room, facing 247.5° (west-south-west): the trace
 * crosses a two-sided line, passes through three of the bonuses lying in a
 * row at x −192, and meets a one-sided wall.
 */
const SPOT = { x: -123, y: -955, angle: 0xb0000000 };
/** Tics of zooming in (= held): 1.02 per tic. */
const ZOOM_TICS = 80;

test.use({ viewport: { width: 1600, height: 1200 } });

test.describe('the trace overlay on MAP01', () => {
  test.skip(!hasFreedoom2, 'wads/freedoom2.wad not present (see wads/README.md)');

  const wad = hasFreedoom2 ? Wad.fromBuffer(new Uint8Array(readFileSync(FREEDOOM2)).buffer) : null;

  /** The same scene in Node: what the trace crosses, and the automap's frame with the overlay on. */
  function core(): { hits: TraceHit[]; hash: number } {
    const level = loadLevel(wad!, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    const mo = game.player!.mo;
    placePlayer(level, game.player!, SPOT.x * FRACUNIT, SPOT.y * FRACUNIT, SPOT.angle);
    const view = createAutomapView(level, 320, 200);
    const builder = new TicCmdBuilder();
    for (let tic = 0; tic < ZOOM_TICS; tic++) {
      game.tick(builder.build(noKeys()));
      automapTicker(view, mo, { zoomMul: M_ZOOMIN, panX: 0, panY: 0 });
    }
    toggleTraceOverlay(view);
    const fb = new Framebuffer();
    drawAutomap(fb, level, view, mo);
    const hits = traceAhead(level, mo).hits.map((ic): TraceHit =>
      'line' in ic
        ? { kind: 'line', line: level.lines.indexOf(ic.line), frac: ic.frac }
        : { kind: 'thing', type: ic.thing.type, x: ic.thing.x / FRACUNIT, y: ic.thing.y / FRACUNIT, frac: ic.frac },
    );
    return { hits, hash: fb.hash() };
  }

  async function open(page: Page): Promise<void> {
    await page.goto('/?paused=1&hud=0&map=MAP01');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
  }

  test('lists what the trace crosses, nearest first, and draws it exactly as core does', async ({ page }) => {
    const expected = core();
    // Line, things, wall: lines and things sorted together by distance.
    expect(expected.hits.map((h) => h.kind)).toEqual(['line', 'thing', 'thing', 'thing', 'line']);
    expect(expected.hits.every((h, i) => i === 0 || h.frac >= expected.hits[i - 1]!.frac)).toBe(true);

    await open(page);
    await page.evaluate((s) => window.__mcpDoom!.setPlayer(s.x, s.y, s.angle), SPOT);
    await page.locator('canvas').click(); // focus the page for the keyboard
    await page.keyboard.down('Equal');
    await page.evaluate((n) => window.__mcpDoom!.runTics(n), ZOOM_TICS);
    await page.keyboard.up('Equal');
    await page.keyboard.press('KeyT');

    expect(await page.evaluate(() => window.__mcpDoom!.trace())).toEqual(expected.hits);
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(expected.hash);
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/41-trace-overlay.png', style: HIDE_OVERLAYS });

    // T again, or the hook, turns it off.
    await page.evaluate(() => window.__mcpDoom!.setTraceOverlay(false));
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).not.toBe(expected.hash);
  });
});
