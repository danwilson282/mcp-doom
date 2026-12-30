import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { repliesOverMcp, SCRIPT } from '../../../../test/helpers/bothAdapters';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { briefing } from '../../../agent/config/briefing';
import { Host } from '../../../agent/host';
import { openHost } from '../../../agent/openHost';
import { MemoryRunStore } from '../../../agent/runStore';
import { sk_medium } from '../../../core/game';
import { offerTools, type PageTool, type ToolRegistry } from './webmcp';

/** A browser's side of WebMCP, as far as we use it. */
class FakeRegistry implements ToolRegistry {
  readonly tools = new Map<string, PageTool>();
  constructor(private readonly refuses?: string) {}

  async registerTool(tool: PageTool, { signal }: { signal: AbortSignal }): Promise<void> {
    if (tool.name === this.refuses) throw new Error(`no room for ${tool.name}`);
    this.tools.set(tool.name, tool);
    signal.addEventListener('abort', () => this.tools.delete(tool.name));
  }

  call(name: string, inputs: object = {}): Promise<string> {
    return this.tools.get(name)!.execute(inputs);
  }
}

const noGame = (): Host => new Host({ open: () => Promise.reject(new Error('not here')) });

describe('offerTools', () => {
  it('offers the briefing, then the same tools as the MCP server, but for the pictures', async () => {
    const browser = new FakeRegistry();
    await offerTools(browser, noGame());
    expect([...browser.tools.keys()]).toEqual(['briefing', 'status', 'play', 'comment', 'look', 'history']);
    expect(browser.tools.get('play')!.inputSchema).toMatchObject({ type: 'object', required: ['slip'] });
  });

  it('the briefing doesn’t send anyone to a tool that isn’t there', async () => {
    const browser = new FakeRegistry();
    await offerTools(browser, noGame());
    const text = await browser.call('briefing');
    expect(text).toBe(briefing({ pictures: false }));
    expect(text).not.toMatch(/screenshot|"map"/);
    expect(briefing()).toMatch(/"screenshot"/);
  });

  it('says which tools only look, so that a browser needn’t ask the user each time', async () => {
    const browser = new FakeRegistry();
    await offerTools(browser, noGame());
    const looking = [...browser.tools.values()].filter(({ annotations }) => annotations.readOnlyHint).map(({ name }) => name);
    expect(looking).toEqual(['briefing', 'look', 'history']);
  });

  it('answers a mistake in words, and doesn’t throw', async () => {
    const browser = new FakeRegistry();
    await offerTools(browser, noGame());
    expect(await browser.call('look')).toMatch(/^There's no game yet/);
    expect(await browser.call('play', { slip: 5 })).toMatch(/"slip" must be text/);
  });

  it('takes them all back', async () => {
    const browser = new FakeRegistry();
    const withdraw = await offerTools(browser, noGame());
    withdraw();
    expect(browser.tools.size).toBe(0);
  });

  it('all or nothing: if the browser refuses one, the others go too', async () => {
    const browser = new FakeRegistry('look');
    await expect(offerTools(browser, noGame())).rejects.toThrow(/no room for look/);
    expect(browser.tools.size).toBe(0);
  });
});

describeIfWad('freedoom2.wad', 'both adapters', (wadPath) => {
  it('the same script gets the same replies', async () => {
    const wad = new Uint8Array(readFileSync(wadPath)).buffer;
    const [one, other] = [openHost({ wad, store: new MemoryRunStore() }), openHost({ wad, store: new MemoryRunStore() })];
    await Promise.all([one.start('MAP01', sk_medium), other.start('MAP01', sk_medium)]);
    const browser = new FakeRegistry();
    await offerTools(browser, other);
    const replies: string[] = [];
    for (const [name, inputs] of SCRIPT) replies.push(await browser.call(name, inputs));
    expect(replies).toEqual(await repliesOverMcp(one));
  });
});
