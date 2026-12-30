import { expect, type Page, test } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HeadlessGame } from '../src/agent/HeadlessGame';
import { loadoutFor } from '../src/agent/loadout';
import { Run } from '../src/agent/run';
import { playTurn } from '../src/agent/turn';
import { sk_hard } from '../src/core/game';
import type {} from '../src/platform/browser/control/main'; // types window.__control
import type {} from '../src/platform/browser/debugHook'; // types window.__mcpDoom

const ROOT = join(import.meta.dirname, '..');
const FREEDOOM2 = join(ROOT, 'wads', 'freedoom2.wad');

interface Agent {
  readonly url: string;
  /** Calls a tool, and returns its text. */
  ask(name: string, args?: Record<string, unknown>): Promise<string>;
  leave(): Promise<void>;
}

/** An agent's program: starts the real server, and calls its tools. */
async function connect(): Promise<Agent> {
  const runs = mkdtempSync(join(tmpdir(), 'runs-'));
  const client = new Client({ name: 'e2e', version: '1' });
  const env = { ...(process.env as Record<string, string>), MCP_DOOM_RUNS: runs, MCP_DOOM_PORT: '0' };
  await client.connect(new StdioClientTransport({ command: join(ROOT, 'node_modules/.bin/tsx'), args: [join(ROOT, 'src/platform/mcp/server.ts'), FREEDOOM2], env, stderr: 'ignore' }));
  const ask = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const { content } = await client.callTool({ name, arguments: args });
    return (content as { text: string }[])[0]!.text;
  };
  const url = /http:\/\/localhost:\d+/.exec(await ask('look'))![0];
  return {
    url,
    ask,
    leave: async () => {
      await client.close();
      rmSync(runs, { recursive: true });
    },
  };
}

/** Until the page has shown everything it's been sent. */
const caughtUp = (page: Page, tics: number) => page.waitForFunction((n) => window.__control?.tics() === n && window.__control.backlog() === 0, tics);
/** `difficulty` is from 1 to 5. */
const pick = async (page: Page, map: string, difficulty: number): Promise<void> => {
  await page.getByLabel('Map').selectOption(map);
  await page.getByLabel('Difficulty').selectOption(String(difficulty));
  await page.getByRole('button', { name: 'Start' }).click();
};

test.describe('the control room', () => {
  test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');
  let agent: Agent;
  test.beforeEach(async () => {
    agent = await connect();
  });
  test.afterEach(() => agent.leave());

  test('the user plays a game of their own, on a page of its own', async ({ page, context }) => {
    await page.goto(agent.url);
    const status = agent.ask('status');
    await pick(page, 'MAP01', 3);
    await status;
    const opening = context.waitForEvent('page');
    await page.getByRole('link', { name: 'Play it yourself' }).click();
    const own = await opening;
    const help = own.getByTestId('help');
    await own.waitForFunction(() => window.__mcpDoom?.gamestate().gamestate === 'demoscreen');
    await expect(help).toBeVisible();
    await expect(own.locator('#status')).toBeHidden();
    for (let i = 0; i < 3; i++) await own.keyboard.press('Enter'); // the menu, New Game, and the skill it offers
    await own.waitForFunction(() => window.__mcpDoom!.gamestate().gamestate === 'level' && !window.__mcpDoom!.demo() && !window.__mcpDoom!.melting());
    await expect(help).toBeHidden();
    expect(await own.evaluate(() => window.__mcpDoom!.view().view)).toBe('3d');

    // Both keys fire. Enter does even with a message to show again, which is what it's for in the original.
    await own.evaluate(() => window.__mcpDoom!.setGodMode(true));
    await own.waitForFunction(() => window.__mcpDoom!.message() !== null);
    const firing = () => own.evaluate(() => (window.__mcpDoom!.ticcmd().buttons & 1) === 1);
    for (const key of ['Enter', 'Control']) {
      await own.keyboard.down(key);
      await expect.poll(firing).toBe(true);
      await own.keyboard.up(key);
      await expect.poll(firing).toBe(false);
    }

    // The keys that are for working on the engine aren't there.
    const skill = await own.evaluate(() => window.__mcpDoom!.world()!.skill);
    for (const key of ['v', 'k', 'g', ']', 'c', 'l', 'n', '-']) await own.keyboard.press(key);
    expect(await own.evaluate(() => [window.__mcpDoom!.view(), window.__mcpDoom!.world()!.skill])).toEqual([{ view: '3d', palette: 0 }, skill]);
    // The player walks, and the map shows only what they've seen.
    const at = () => own.evaluate(() => window.__mcpDoom!.player());
    const before = await at();
    await own.keyboard.down('ArrowUp');
    await expect.poll(at).not.toEqual(before);
    await own.keyboard.up('ArrowUp');
    await own.keyboard.press('Tab');
    expect(await own.evaluate(() => window.__mcpDoom!.view().view)).toBe('automap');
    await own.evaluate(() => window.__mcpDoom!.pause());
    const seen = await own.evaluate(() => window.__mcpDoom!.framebufferHash());
    await own.keyboard.press('r');
    expect(await own.evaluate(() => window.__mcpDoom!.framebufferHash())).toBe(seen);
    await own.evaluate(() => window.__mcpDoom!.setAutomapReveal(true));
    expect(await own.evaluate(() => window.__mcpDoom!.framebufferHash())).not.toBe(seen);

    // Ctrl+W, while firing, closes the tab on some computers. It asks first.
    const asking = own.waitForEvent('dialog');
    await own.close({ runBeforeUnload: true });
    const question = await asking;
    expect(question.type()).toBe('beforeunload');
    await question.dismiss();

    // The agent's game is where it was.
    expect(await agent.ask('status')).toContain('attempt 1: playing, 0 tics in');
  });

  test('pick a map, watch, and see just what the agent’s game looks like', async ({ page, context }) => {
    await page.goto(agent.url);
    const status = agent.ask('status', { model: 'claude-opus-5-6', effort: 'high' }); // it's waiting for us
    await pick(page, 'MAP01', 4);
    expect(await status).toBe('MAP01, difficulty 4 of 5\nattempt 1: playing, 0 tics in');

    // The same game, played here.
    const ours = new HeadlessGame({ wad: new Uint8Array(readFileSync(FREEDOOM2)).buffer, map: 'MAP01', skill: sk_hard, loadout: loadoutFor('MAP01', sk_hard) });
    const run = new Run(ours);
    for (const slip of ['forward 30', 'forward 30', 'use, wait 30', 'right 20 + fire 9']) {
      await agent.ask('play', { slip });
      playTurn(run, slip);
    }
    const { tics } = run.attempts[0]!;
    await caughtUp(page, tics);
    expect(await page.evaluate(() => window.__control!.hash())).toBe(ours.hash());
    expect(await page.evaluate(() => window.__control!.screenHash())).toBe(ours.screenHash());
    await expect(page.getByTestId('now')).toHaveText('The agent is thinking');
    await expect(page.getByTestId('turn')).toContainText('right 20 + fire 9');
    await expect(page.getByRole('button', { name: 'Start' })).toBeHidden(); // not in the middle of an attempt
    await page.screenshot({ path: 'docs/lessons/img/65-control-room.png' });

    // Another page, opened late.
    const late = await context.newPage();
    await late.goto(agent.url);
    await caughtUp(late, tics);
    expect(await late.evaluate(() => window.__control!.screenHash())).toBe(ours.screenHash());
  });

  test('watch the agent die, and give it another go', async ({ page }) => {
    await page.goto(agent.url);
    await pick(page, 'MAP10', 5);
    const again = page.getByRole('button', { name: 'another attempt' });
    await expect(again).toBeHidden();
    await expect.poll(() => agent.ask('look')).toMatch(/^health/);
    let text = '';
    for (let i = 0; !text.startsWith('You died'); i++) text = await agent.ask('play', { slip: i % 3 === 2 ? 'left 40' : 'forward 30' });
    expect(text).toContain(agent.url);

    await expect(page.getByTestId('now')).toHaveText('The agent died', { timeout: 20_000 });
    await page.screenshot({ path: 'docs/lessons/img/65-died.png' });
    const status = agent.ask('status', { model: 'claude-opus-5-6', effort: 'high' });
    await again.click();
    expect(await status).toMatch(/attempt 2: playing, 0 tics in$/);
    await expect(page.getByTestId('attempts')).toContainText('2');
    await agent.ask('play', { slip: 'wait 5' });
    await caughtUp(page, 5);
    expect(await page.evaluate(() => window.__control!.problem())).toBeNull();
  });

  test('abandon an attempt, and start again', async ({ page }) => {
    await page.goto(agent.url);
    const abandon = page.getByRole('button', { name: 'Abandon this attempt' });
    await expect(page.getByTestId('now')).toHaveText('The agent is waiting for you');
    await expect(abandon).toBeHidden(); // there isn't one
    await pick(page, 'MAP01', 3);
    await expect(abandon).toBeVisible();
    await agent.ask('play', { slip: 'forward 30' });
    await caughtUp(page, 30);

    // It asks first.
    const sure = page.getByRole('dialog', { name: 'Abandon this attempt?' });
    await abandon.click();
    await sure.getByRole('button', { name: 'Keep playing' }).click();
    await expect(sure).toBeHidden();
    expect(await agent.ask('look')).toMatch(/^health/);
    await abandon.click();
    await page.screenshot({ path: 'docs/lessons/img/65-abandon.png' });
    await sure.getByRole('button', { name: 'Abandon it' }).click();

    await expect(page.getByTestId('now')).toHaveText('You abandoned the attempt');
    await expect(page.getByTestId('attempts')).toHaveText('1: abandoned, 0.9 s');
    await expect(abandon).toBeHidden();
    await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Attempt' })).toContainText('MAP01 #1: abandoned');
    expect(await agent.ask('look')).toContain('The user abandoned this attempt');

    await page.getByRole('button', { name: 'another attempt' }).click();
    await expect(page.getByTestId('now')).toHaveText('The agent is thinking');
    await expect(abandon).toBeVisible();
    // Asked, but the attempt ends before they answer: there's nothing left to ask about.
    await abandon.click();
    const response = await page.request.post(`${agent.url}/abandon`, { data: {} });
    expect(response.status()).toBe(204);
    await expect(sure).toBeHidden();
  });

  test('says when the agent’s program has gone', async ({ page }) => {
    const other = await connect();
    await page.goto(other.url);
    await expect(page.getByTestId('now')).toHaveText('The agent is waiting for you');
    await other.leave();
    await expect(page.getByTestId('now')).toHaveText(/disconnected/);
  });
});
