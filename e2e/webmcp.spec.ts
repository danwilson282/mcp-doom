import { chromium, expect, type Page, test } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { build } from 'vite';
import { HeadlessGame } from '../src/agent/HeadlessGame';
import { loadoutFor } from '../src/agent/loadout';
import { openHost } from '../src/agent/openHost';
import { MemoryRunStore } from '../src/agent/runStore';
import { sk_medium } from '../src/core/game';
import type {} from '../src/platform/browser/control/room'; // types window.__control
import { repliesOverMcp, SCRIPT } from '../test/helpers/bothAdapters';
import { shortWad } from '../test/helpers/shortWad';
import { webmcpConfig } from '../vite.webmcp.config';

const ROOT = join(import.meta.dirname, '..');
const FREEDOOM2 = join(ROOT, 'wads', 'freedoom2.wad');
const TYPES: Readonly<Record<string, string>> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

// Off by default in every browser, for now.
test.use({ launchOptions: { args: ['--enable-blink-features=WebMCP'] } });

/** The page's side of Chrome's API that an agent uses, and our page doesn't. */
interface AgentSide {
  getTools(): Promise<{ name: string }[]>;
  executeTool(tool: { name: string }, inputs: object): Promise<string>;
}

/** Calls a tool as the browser's agent would. */
const ask = (page: Page, name: string, inputs: object = {}): Promise<string> =>
  page.evaluate(
    async ([name, inputs]) => {
      const browser = document.modelContext as unknown as AgentSide; // the same object, seen from the other side
      const tool = (await browser.getTools()).find((t) => t.name === name);
      return tool ? browser.executeTool(tool, inputs) : `no tool called ${name}`;
    },
    [name, inputs] as const,
  );
const toolNames = (page: Page): Promise<string[]> => page.evaluate(async () => (await (document.modelContext as unknown as AgentSide).getTools()).map(({ name }) => name).sort());

test.describe('the WebMCP page, as static files', () => {
  test.describe.configure({ mode: 'serial' }); // one build for all of them
  let server: Server;
  let url = '';
  let files = '';
  /** What the page has asked for. */
  const asked: string[] = [];

  test.beforeAll(async ({}, info) => {
    files = info.outputPath('site');
    await build({ ...webmcpConfig(info.outputPath('none'), files), configFile: false, logLevel: 'error' });
    // It hands out files, and that's all it can do. In a folder, as on GitHub Pages.
    server = createServer((req, res) => {
      const path = decodeURIComponent(req.url ?? '').replace(/^\/doom\//, '') || 'index.html';
      asked.push(`${req.method} ${path}`);
      const file = join(files, path);
      if (path.includes('..') || !existsSync(file)) return void res.writeHead(404).end();
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://localhost:${(server.address() as AddressInfo).port}/doom/`;
  });
  test.afterAll(() => void server.close());

  test('has no WAD in it, unless it’s given one', () => {
    expect(readdirSync(files, { recursive: true, encoding: 'utf8' }).filter((name) => /wad$/i.test(name))).toEqual([]);
  });

  test('in a browser without WebMCP, says so', async () => {
    const plain = await chromium.launch({ args: [] }); // without the flag
    const page = await plain.newPage();
    await page.goto(url);
    await expect(page.getByTestId('tools')).toContainText('This browser doesn’t have WebMCP');
    // And how to get one that does, in view, even with a game open and the panel full.
    const instructions = page.getByRole('link', { name: 'How to connect an agent' });
    await expect(instructions).toBeInViewport({ ratio: 1 });
    if (existsSync(FREEDOOM2)) {
      await page.getByLabel('WAD file').setInputFiles(FREEDOOM2);
      await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
      await expect(page.getByTestId('tools')).toBeInViewport({ ratio: 1 });
      await expect(instructions).toBeInViewport({ ratio: 1 });
    }
    await plain.close();
  });

  test('links to instructions for connecting an agent, in a tab of their own', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(url);
    const opening = context.waitForEvent('page'); // not this one: leaving it would end the game
    await page.getByRole('link', { name: 'How to connect an agent' }).click();
    const instructions = await opening;
    await expect(instructions.getByRole('heading', { level: 1 })).toHaveText('Connect an agent');
    await instructions.getByRole('button', { name: 'Copy the instruction for the agent' }).click();
    await expect(instructions.getByRole('button', { name: 'Copy the instruction for the agent' })).toHaveText('Copied');
    expect(await instructions.evaluate(() => navigator.clipboard.readText())).toBe("Open https://mcp-doom.dms-corporate.co.uk and wait for me to pick a level. Then play the game using only the page's WebMCP tools. Call briefing first.");
    await instructions.screenshot({ path: 'docs/lessons/img/71-instructions.png', fullPage: true });
    await instructions.getByRole('link', { name: 'Back to the game' }).click();
    await expect(instructions.getByTestId('tools')).toBeVisible();
  });

  test('a file that isn’t a WAD is turned down', async ({ page }) => {
    await page.goto(url);
    await page.getByLabel('WAD file').setInputFiles({ name: 'cat.wad', mimeType: 'application/octet-stream', buffer: Buffer.from('not a WAD, I’m afraid') });
    await expect(page.getByTestId('trouble')).toContainText('cat.wad');
    await expect(page.getByRole('button', { name: 'Start' })).toBeHidden();
    expect(await toolNames(page)).toEqual([]);
  });

  test('a WAD the site offers can be picked, beside the user’s own', async ({ page }, info) => {
    test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');
    // Freedoom stands in for whatever a site may offer.
    const plain = files;
    const offered = info.outputPath('offered');
    mkdirSync(offered, { recursive: true });
    writeFileSync(join(offered, 'game #1.wad'), readFileSync(FREEDOOM2));
    files = info.outputPath('site-with-wad');
    try {
      await build({ ...webmcpConfig(offered, files), configFile: false, logLevel: 'error' });
      await page.goto(url);
      await expect(page.getByLabel('Or your own WAD file')).toBeVisible();
      await page.screenshot({ path: 'docs/lessons/img/71-hosted-wad.png' });
      await page.getByRole('button', { name: 'Use game #1.wad (28.8 MB)' }).click();
      await expect(page.getByTestId('tools')).toContainText('The tools are ready');
      await expect(page.getByTestId('wad')).toContainText('game #1.wad');
      await page.getByRole('button', { name: 'Start' }).click();
      await expect.poll(() => ask(page, 'look')).toMatch(/^health 100/);
    } finally {
      files = plain;
    }
  });

  test('an agent plays, with the same replies as over MCP, and the run is there after a reload', async ({ page }) => {
    test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');
    asked.length = 0;
    const elsewhere: string[] = [];
    page.on('request', (request) => {
      if (/^http/.test(request.url()) && !request.url().startsWith(url)) elsewhere.push(request.url());
    });
    await page.goto(url);
    await page.getByLabel('WAD file').setInputFiles(FREEDOOM2);
    await expect(page.getByTestId('tools')).toContainText('The tools are ready');
    expect(await toolNames(page)).toEqual(['briefing', 'comment', 'history', 'look', 'play', 'status']);
    expect(await ask(page, 'look')).toMatch(/^There's no game yet: the user picks the level, on this page/);
    const status = ask(page, 'status'); // it's waiting for us
    await page.getByLabel('Map').selectOption('MAP01');
    await page.getByRole('button', { name: 'Start' }).click();
    expect(await status).toMatch(/^MAP01, difficulty 3 of 5\nattempt 1: playing, 0 tics in/);

    const wad = new Uint8Array(readFileSync(FREEDOOM2)).buffer;
    const host = openHost({ wad, store: new MemoryRunStore() });
    await host.start('MAP01', sk_medium);
    const replies: string[] = [];
    for (const [name, inputs] of SCRIPT) replies.push(await ask(page, name, inputs));
    expect(replies).toEqual(await repliesOverMcp(host));

    // The user sees the agent's game.
    const { snapshot, run } = host.table!;
    const { tics } = run.attempts[0]!;
    await page.waitForFunction((n) => window.__control?.tics() === n && window.__control.backlog() === 0, tics);
    const ours = new HeadlessGame({ wad, map: 'MAP01', skill: sk_medium, loadout: loadoutFor('MAP01', sk_medium) });
    for (const cmd of snapshot().cmds) ours.tick(cmd);
    expect(await page.evaluate(() => window.__control!.screenHash())).toBe(ours.screenHash());
    await expect(page.getByTestId('turn')).toContainText('right 20 + fire 9');
    await page.screenshot({ path: 'docs/lessons/img/71-webmcp.png' });

    // Leave, and come back. The WAD and the run are both still there.
    await page.reload();
    await expect(page.getByTestId('tools')).toContainText('The tools are ready');
    await expect(page.getByTestId('wad')).toContainText('freedoom2.wad');
    await expect(page.getByRole('combobox', { name: 'Attempt' })).toContainText(`MAP01 #1: unfinished, ${(tics / 35).toFixed(1)} s`);

    // An attempt the user abandons, and another.
    await page.getByRole('button', { name: 'Start' }).click();
    await ask(page, 'play', { slip: 'forward 30' });
    await page.getByRole('button', { name: 'Abandon this attempt' }).click();
    await page.getByRole('button', { name: 'Abandon it' }).click();
    await expect.poll(() => ask(page, 'look')).toContain('The user abandoned this attempt'); // a dialog says it's closed a moment after
    await page.getByRole('button', { name: 'another attempt' }).click();
    await expect.poll(() => ask(page, 'look')).toMatch(/^health/);

    // And nothing but the page's own files was ever asked for.
    expect(elsewhere).toEqual([]);
    expect(asked.filter((request) => !/^GET ((?:index|instructions|play)\.html|favicon\.ico|wads\/index\.json|assets\/[\w.-]+)$/.test(request))).toEqual([]);
  });

  test('the user plays a game of their own, on the WAD they picked', async ({ page, context }) => {
    test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');
    asked.length = 0;
    const early = await context.newPage();
    await early.goto(`${url}play.html`);
    await expect(early.locator('#status')).toHaveText('There’s no game file yet. Pick one on the game’s page first, then reload this one.');
    await early.close();

    await page.goto(url);
    const link = page.getByRole('link', { name: 'Play it yourself' });
    await expect(page.getByTestId('wad')).toHaveText('Pick a WAD file');
    await expect(link).toBeHidden(); // nothing to play yet
    await page.getByLabel('WAD file').setInputFiles(FREEDOOM2);
    const opening = context.waitForEvent('page');
    await link.click(); // it's there once the WAD has been kept
    const own = await opening;
    const help = own.getByTestId('help');
    await expect(help).toBeVisible();
    await expect(own.locator('#status')).toBeHidden();
    await own.waitForTimeout(1500); // the title melts in
    await own.screenshot({ path: 'docs/lessons/img/71-play-title.png' });
    for (let i = 0; i < 3; i++) await own.keyboard.press('Enter');
    await expect(help).toBeHidden();
    await own.waitForTimeout(2000);
    await own.screenshot({ path: 'docs/lessons/img/71-play.png' });
    expect(asked.filter((request) => !/^GET ((?:index|instructions|play)\.html|favicon\.ico|wads\/index\.json|assets\/[\w.-]+)$/.test(request))).toEqual([]);
  });

  test('a finished level has a replay, a video and a place on the leaderboard, all kept in this browser', async ({ page }) => {
    test.skip(!existsSync(FREEDOOM2), 'wads/freedoom2.wad not present (see wads/README.md)');
    test.slow(); // the video is filmed as it plays
    asked.length = 0;
    const board = page.getByRole('dialog', { name: 'Leaderboard' });
    const onTheBoard = async (): Promise<void> => {
      await page.getByRole('button', { name: 'Leaderboard' }).click();
      await expect(board.locator('tbody tr')).toHaveCount(1);
      await expect(board.locator('tbody tr')).toContainText(/Opus 5.6, high effort.*MAP01, difficulty 3.*1 of 1/);
    };
    await page.goto(url);
    await page.getByLabel('WAD file').setInputFiles({ name: 'short.wad', mimeType: 'application/octet-stream', buffer: Buffer.from(shortWad(FREEDOOM2)) });
    await page.getByRole('button', { name: 'Start' }).click();
    await ask(page, 'status', { model: 'claude-opus-5-6', effort: 'high' });
    for (const slip of ['wait 45', 'wait 40, fire 10']) await ask(page, 'play', { slip });
    expect(await ask(page, 'play', { slip: 'forward 35 + fire', say: 'Found the way out!' })).toMatch(/^You finished the level! Your score is \d+/);

    const end = page.getByTestId('end');
    await expect(page.getByTestId('replay')).toContainText('Filming as it plays');
    await expect(end).toContainText('Your video is ready', { timeout: 40_000 });
    await expect(end).not.toContainText('no sound');
    const downloading = page.waitForEvent('download');
    await end.getByRole('link', { name: 'Download the video' }).click();
    const video = await downloading;
    expect(video.suggestedFilename()).toMatch(/^mcp-doom-MAP01-difficulty-3-attempt-1-completed\.(mp4|webm)$/);
    expect(statSync(await video.path()).size).toBeGreaterThan(50_000);
    await onTheBoard();
    await page.screenshot({ path: 'docs/lessons/img/71-leaderboard.png' });

    // Come back another day: both are still there.
    await page.reload();
    await onTheBoard();
    await board.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: 'Watch', exact: true }).click();
    await expect(page.getByTestId('replay')).toContainText('Filming as it plays');
    expect(await page.evaluate(() => window.__control!.problem())).toBeNull();

    // Another WAD has its own runs, and the first one's come back with it.
    await page.getByRole('button', { name: 'Back to the game' }).click();
    await page.getByLabel('WAD file').setInputFiles(FREEDOOM2);
    await expect(page.getByTestId('wad')).toContainText('freedoom2.wad');
    await expect(page.getByTestId('tools')).toContainText('The tools are ready');
    await expect(page.getByRole('combobox', { name: 'Attempt' })).toBeHidden();

    // No server: every request was for one of the site's own files.
    expect(asked.filter((request) => !/^GET ((?:index|instructions|play)\.html|favicon\.ico|wads\/index\.json|assets\/[\w.-]+)$/.test(request))).toEqual([]);
  });
});
