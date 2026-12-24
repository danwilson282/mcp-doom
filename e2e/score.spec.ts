import { expect, test } from '@playwright/test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { MemoryRunStore } from '../src/agent/runStore';
import { callTool, createTools } from '../src/agent/tools';
import { sk_hard, sk_medium } from '../src/core/game';
import { openControlRoom } from '../src/platform/mcp/controlRoom';
import { openHost } from '../src/platform/mcp/server';
import { shortWad } from '../test/helpers/shortWad';

const FREEDOOM2 = join(import.meta.dirname, '..', 'wads', 'freedoom2.wad');

test('a finished run shows the same score to the agent, the user and the file', async ({ page }) => {
  test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');
  const wad = shortWad(FREEDOOM2);
  const store = new MemoryRunStore();
  const host = openHost({ wad, store });
  const tools = createTools(host);
  const play = async (slip: string): Promise<string> => (await callTool(tools, 'play', { slip })).text;
  const room = await openControlRoom({ host, store, wad, maps: ['MAP01'], port: 0 });
  try {
    await page.addInitScript(() => Object.defineProperty(navigator, 'userActivation', { value: { hasBeenActive: false } })); // or the replay would start
    await page.goto(room.url);
    await host.start('MAP01', sk_hard);
    await play('wait 35');
    const reply = await play('forward 35');

    // The agent. It walked straight out, so it earned nothing for kills.
    expect(reply).toContain('Your score is 83: 55 out of 100 for how you played, x 1.50 for how hard it was.');
    const { figures } = host.results!;
    expect(figures).toMatchObject({ kills: 0, par: 30, health: 100 });
    expect(figures.maxkills).toBeGreaterThan(0);
    expect(reply).toContain(`kills: 0 of ${figures.maxkills} (0 of 45)`);

    // The user.
    const end = page.getByTestId('end');
    await expect(end).toContainText('Score: 83');
    await expect(end).toContainText('55 out of 100, x 1.50 for how hard it was');
    await expect(end.getByRole('row', { name: /^difficulty/ })).toHaveText(/4 of 5.*x 1.50/);
    await expect(end.getByRole('row', { name: /^kills/ })).toHaveText(new RegExp(`0 of ${figures.maxkills}.*0 of 45`));
    await expect(end.getByRole('row', { name: /^time/ })).toHaveText(/0:01, par 0:30.*30 of 30/);
    await expect(end.getByRole('row', { name: /^tool calls/ })).toHaveText(/2/);
    await expect(page.getByTestId('attempts')).toContainText('Score: 83');
    await page.screenshot({ path: 'docs/lessons/img/69-results.png' });

    // The file.
    expect((await store.load((await store.list())[0]!)).results).toEqual(host.results);

    // Another attempt's replay has no score of its own, and a new run starts afresh.
    await host.start('MAP01', sk_medium);
    await expect(end).toBeHidden();
    await expect(page.getByTestId('attempts')).not.toContainText('Score');
  } finally {
    await room.close();
  }
});
