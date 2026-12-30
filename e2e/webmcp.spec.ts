import { chromium, expect, type Page, test } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { build } from 'vite';
import { HeadlessGame } from '../src/agent/HeadlessGame';
import { loadoutFor } from '../src/agent/loadout';
import { openHost } from '../src/agent/openHost';
import { MemoryRunStore } from '../src/agent/runStore';
import { sk_medium } from '../src/core/game';
import type {} from '../src/platform/browser/webmcp/main'; // types window.__webmcp
import { repliesOverMcp, SCRIPT } from '../test/helpers/bothAdapters';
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
    await plain.close();
  });

  test('a file that isn’t a WAD is turned down', async ({ page }) => {
    await page.goto(url);
    await page.getByLabel('WAD file').setInputFiles({ name: 'cat.wad', mimeType: 'application/octet-stream', buffer: Buffer.from('not a WAD, I’m afraid') });
    await expect(page.getByRole('alert')).toContainText('cat.wad');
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
    await page.waitForFunction((n) => window.__webmcp?.tics() === n && window.__webmcp.backlog() === 0, tics);
    const ours = new HeadlessGame({ wad, map: 'MAP01', skill: sk_medium, loadout: loadoutFor('MAP01', sk_medium) });
    for (const cmd of snapshot().cmds) ours.tick(cmd);
    expect(await page.evaluate(() => window.__webmcp!.screenHash())).toBe(ours.screenHash());
    await expect(page.getByTestId('turn')).toContainText('right 20 + fire 9');
    await page.screenshot({ path: 'docs/lessons/img/71-webmcp.png' });

    // Leave, and come back. The WAD and the run are both still there.
    await page.reload();
    await expect(page.getByTestId('tools')).toContainText('The tools are ready');
    await expect(page.getByTestId('wad')).toContainText('freedoom2.wad');
    await expect(page.getByTestId('runs')).toHaveText(`MAP01, difficulty 3, attempt 1: playing, ${(tics / 35).toFixed(1)} s`);

    // An attempt the user abandons, and another.
    await page.getByRole('button', { name: 'Start' }).click();
    await ask(page, 'play', { slip: 'forward 30' });
    await page.getByRole('button', { name: 'Abandon this attempt' }).click();
    expect(await ask(page, 'look')).toContain('The user abandoned this attempt');
    await page.getByRole('button', { name: 'another attempt' }).click();
    await expect.poll(() => ask(page, 'look')).toMatch(/^health/);

    // And nothing but the page's own files was ever asked for.
    expect(elsewhere).toEqual([]);
    expect(asked.filter((request) => !/^GET (index\.html|favicon\.ico|wads\/index\.json|assets\/[\w.-]+)$/.test(request))).toEqual([]);
  });
});
