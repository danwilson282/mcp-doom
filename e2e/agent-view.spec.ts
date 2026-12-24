import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HeadlessGame } from '../src/agent/HeadlessGame';
import { thingsText } from '../src/agent/view/format';
import { emptyTicCmd } from '../src/core/game';
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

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
});
