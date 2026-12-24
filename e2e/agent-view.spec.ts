import { expect, test } from '@playwright/test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HeadlessGame } from '../src/agent/HeadlessGame';
import { thingsText } from '../src/agent/view/format';
import { viewText } from '../src/agent/view/view';
import { emptyTicCmd } from '../src/core/game';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom
import { encodePng } from '../src/platform/node/png';
import { drawRays } from '../tools/agent-view';

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');

/** The first tic of a map: what the agent is told, for the picture a person gets. */
const SCENES = [
  { map: 'MAP14', text: ['bare-chested masked man with a pistol: 320 ahead down 60', '2 x small yellow lamp: 200 left 40 down 50; 200 right 40 down 50'] },
  { map: 'MAP02', text: ['3 x bare-chested masked man with a pistol: 490 left 11; 510 left 18; 510 right 18', 'red keycard: 330 right 40 up 110'] },
];

test.describe('what an agent is told about the things in view', () => {
  test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');

  for (const { map, text } of SCENES) {
    test(`${map}: the same moment as a picture and as text`, async ({ page }) => {
      const headless = new HeadlessGame({ wad: new Uint8Array(readFileSync(FREEDOOM2)).buffer, map });
      const seen = headless.step(emptyTicCmd());

      await page.goto(`/?map=${map}&view=3d&paused=1`);
      await page.waitForFunction(() => window.__mcpDoom !== undefined);
      await page.evaluate(() => window.__mcpDoom!.whenReady());
      await page.evaluate(() => window.__mcpDoom!.runTics(1));
      expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(headless.screenHash());
      await page.locator('canvas').screenshot({ path: `docs/lessons/img/61-${map.toLowerCase()}.png`, style: '#status, #controls, #tics { visibility: hidden; }' });

      console.log(`${map}\n${thingsText(seen.things, headless.looks)}`);
      expect(thingsText(seen.things, headless.looks).split('\n')).toEqual(text);
    });
  }

  test('MAP01: the whole view, as a picture, as rays on the map, and as text', async ({ page }) => {
    const headless = new HeadlessGame({ wad: new Uint8Array(readFileSync(FREEDOOM2)).buffer, map: 'MAP01' });
    const seen = headless.step(emptyTicCmd());

    await page.goto('/?map=MAP01&view=3d&paused=1');
    await page.waitForFunction(() => window.__mcpDoom !== undefined);
    await page.evaluate(() => window.__mcpDoom!.whenReady());
    await page.evaluate(() => window.__mcpDoom!.runTics(1));
    expect(await page.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(headless.screenHash());
    await page.locator('canvas').screenshot({ path: 'docs/lessons/img/62-map01.png', style: '#status, #controls, #tics { visibility: hidden; }' });
    writeFileSync('docs/lessons/img/62-map01-rays.png', encodePng(drawRays(headless), headless.screen().palette, 2));

    expect(viewText(seen, headless.looks).split('\n')).toEqual([
      'health 100, armor 0, holding pistol (also fist), bullets 50, no keys',
      '',
      'THINGS',
      'nothing but the room',
      '',
      'ROOM',
      'ceiling 128 up',
      'left 44: small steps down, wall 280',
      'left 41 to left 38: small steps down, too dark past 270-280',
      'left 35 to left 9: small steps down 32-64, wall 330-780',
      'left 6 to ahead: small steps down 64, door 900',
      'right 3: small steps down 64, too dark past 800',
      'right 6: small steps down 64, wall 770',
      'right 9 to right 12: small steps down 32, wall 320-420',
      'right 15: small steps down, too dark past 220',
      'right 18 to right 44: small steps down, wall 140-210',
    ]);
  });
});
