import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { recordingOf, RESULTS } from '../test/helpers/runFixtures';
import { shortWad } from '../test/helpers/shortWad';
import { loadoutFor } from '../src/agent/loadout';
import { wadHash } from '../src/agent/recording';
import { MemoryRunStore } from '../src/agent/runStore';
import { scoreOf } from '../src/agent/score';
import { type Skill, sk_hard, sk_medium } from '../src/core/game';
import { openControlRoom } from '../src/platform/mcp/controlRoom';
import { openHost } from '../src/platform/mcp/server';

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');

test('who’s playing, and the leaderboard', async ({ page }) => {
  test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');
  const wad = shortWad(FREEDOOM2);
  const store = new MemoryRunStore();
  const add = async (model: string, effort: string | null, map: string, skill: Skill, kills: number | null): Promise<void> => {
    const id = await store.create({ map, skill, loadout: loadoutFor(map, skill) });
    await store.saveRecording(id, { ...recordingOf(1, 50), wad: wadHash(wad) });
    await store.saveAgent(id, { model, effort });
    if (kills === null) return;
    const figures = { ...RESULTS.figures, kills };
    await store.saveResults(id, { ...RESULTS, map, skill, figures, score: scoreOf(figures, 0, { map, skill }) });
  };
  await add('Opus 5.6', 'high', 'MAP10', sk_hard, 9);
  await add('Opus 5.6', 'high', 'MAP01', sk_medium, 5);
  await add('Opus 5.6', 'medium', 'MAP01', sk_medium, 8);
  await add('Sonnet 5.6', 'high', 'MAP01', sk_medium, 7);
  await add('Sonnet 5.6', 'high', 'MAP01', sk_medium, null);
  await add('Haiku 5.5', null, 'MAP01', sk_medium, null);

  const host = openHost({ wad, store });
  const room = await openControlRoom({ host, store, wad, maps: ['MAP01', 'MAP10'], port: 0 });
  try {
    await page.goto(room.url);
    // The agent says which model it is; the user adds the effort.
    await expect(page.getByTestId('now')).toHaveText('The agent is waiting for you');
    await host.identify('agent', { model: 'claude-opus-5-6' });
    await expect(page.getByLabel('Model')).toHaveValue('Opus 5.6');
    await page.getByLabel('Effort').fill('high');
    await page.getByLabel('Effort').press('Tab');
    await expect.poll(() => host.agent).toEqual({ model: 'Opus 5.6', effort: 'high' });

    await page.getByRole('button', { name: 'Leaderboard' }).click();
    const board = page.getByRole('dialog', { name: 'Leaderboard' });
    const names = board.locator('tbody th');
    await expect(names).toHaveText(['Opus 5.6, high effort', 'Opus 5.6, medium effort', 'Sonnet 5.6, high effort', 'Haiku 5.5']);
    await expect(board.locator('tbody tr').nth(0)).toContainText('MAP10, difficulty 4');
    await expect(board.locator('tbody tr').nth(2)).toContainText('1 of 2');
    await expect(board.locator('tbody tr').nth(3)).toContainText('0 of 1');
    await page.screenshot({ path: 'docs/lessons/img/69-leaderboard.png' });
    // One level: a fair comparison, and a different order.
    await board.getByLabel('Level').selectOption('MAP01, difficulty 3');
    await expect(names).toHaveText(['Opus 5.6, medium effort', 'Sonnet 5.6, high effort', 'Opus 5.6, high effort', 'Haiku 5.5']);
    await board.getByRole('button', { name: 'Close' }).click();
    await expect(board).toBeHidden();
  } finally {
    await room.close();
  }
});
