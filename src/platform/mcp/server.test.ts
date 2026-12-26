import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { briefing } from '../../agent/config/briefing';
import { recordedTics, wadHash } from '../../agent/recording';
import { MemoryRunStore } from '../../agent/runStore';
import { sk_hard, type Skill } from '../../core/game';
import { createServer, openHost, parseArgs } from './server';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const SERVER = join(import.meta.dirname, 'server.ts');

/** Calls a tool the way an agent's program would. */
async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const { content, isError } = await client.callTool({ name, arguments: args });
  const [first] = content as { type: string; text: string }[];
  return { text: first!.text, isError: isError === true };
}

describe('parseArgs', () => {
  it('the WAD, the map and the difficulty, 1 to 5', () => {
    expect(parseArgs([])).toEqual({ file: 'freedoom2.wad', map: null, skill: 2 });
    expect(parseArgs(['DOOM1.WAD', 'e1m3', '4'])).toEqual({ file: 'DOOM1.WAD', map: 'E1M3', skill: 3 });
    for (const bad of ['0', '6', 'hard', '2.5']) expect(() => parseArgs(['x.wad', 'MAP01', bad])).toThrow(/from 1 to 5/);
  });
});

describeIfWad('freedoom2.wad', 'the MCP server', (wadPath) => {
  const wad = new Uint8Array(readFileSync(wadPath)).buffer;
  const clients: Client[] = [];
  afterEach(async () => {
    await Promise.all(clients.splice(0).map((client) => client.close()));
  });

  async function connect(map: string, skill: Skill = sk_hard): Promise<{ client: Client; store: MemoryRunStore }> {
    const store = new MemoryRunStore();
    const host = openHost({ wad, store });
    await host.start(map, skill);
    const server = createServer(host);
    const [ours, theirs] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1' });
    clients.push(client);
    await Promise.all([server.connect(ours), client.connect(theirs)]);
    return { client, store };
  }

  it('greets an agent with the briefing, and its seven tools', async () => {
    const { client } = await connect('MAP01');
    expect(client.getInstructions()).toBe(briefing());
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual(['status', 'play', 'comment', 'look', 'screenshot', 'map', 'history']);
    expect(tools[1]).toMatchObject({ inputSchema: { type: 'object', required: ['slip'] } });
  });

  it('plays an attempt through to a death, and keeps its journal', async () => {
    const { client, store } = await connect('MAP10');
    expect((await call(client, 'look')).text).toMatch(/^health 100/);
    let turns = 0;
    let text = '';
    while (!text.startsWith('You died') && turns < 400) {
      ({ text } = await call(client, 'play', { slip: turns++ % 3 === 2 ? 'left 40' : 'forward 30' }));
    }
    expect(text).toMatch(/^You died after \d+ tics: hurt \d+ by /);
    expect((await call(client, 'play', { slip: 'use' })).isError).toBe(true);
    expect((await call(client, 'history')).text).toMatch(/^attempt 1, died/);
    const [id] = await store.list();
    const { info, events } = await store.load(id!);
    expect(info).toMatchObject({ map: 'MAP10', skill: sk_hard });
    expect(events.at(-1)).toMatchObject({ kind: 'end', state: 'died' });
    // And the recording is of the whole attempt.
    const recording = await store.loadRecording(id!, 1);
    expect(recording).toMatchObject({ wad: wadHash(wad), state: 'died', attempt: 1 });
    expect(text).toContain(`after ${recordedTics(recording)} tics`);
  });

  it('sends pictures as PNG files', async () => {
    const { client } = await connect('MAP01');
    const picture = async (name: string, args: Record<string, unknown> = {}): Promise<number[]> => {
      const { content } = await client.callTool({ name, arguments: args });
      const [image, words] = content as { type: string; data: string; mimeType: string }[];
      expect(image).toMatchObject({ type: 'image', mimeType: 'image/png' });
      expect(words).toMatchObject({ type: 'text' });
      const file = Buffer.from(image!.data, 'base64');
      expect(file.subarray(1, 4).toString('latin1')).toBe('PNG');
      return [file.readUInt32BE(16), file.readUInt32BE(20)]; // its width and height
    };
    expect(await picture('screenshot')).toEqual([320, 200]);
    expect(await picture('screenshot', { size: 'small' })).toEqual([160, 100]);
    expect(await picture('map')).toEqual([320, 200]);
  });

  it('a mistake is a tool error an agent can read, not a broken connection', async () => {
    const { client } = await connect('MAP01');
    expect(await call(client, 'play', { slip: 'jump 5' })).toEqual({ isError: true, text: expect.stringMatching(/no action called "jump"/) });
    expect((await call(client, 'restart')).isError).toBe(true);
    expect((await call(client, 'status')).text).toMatch(/0 tics in$/m);
  });

  it('a journal that can’t be saved doesn’t stop the game', async () => {
    const store = new MemoryRunStore();
    const troubles: string[] = [];
    const host = openHost({ wad, store, onTrouble: (message) => troubles.push(message) });
    await host.start('MAP01', sk_hard);
    store.append = () => Promise.reject(new Error('disk full'));
    expect((await host.play('wait 5')).tics).toBe(5);
    expect(troubles).toEqual([expect.stringMatching(/disk full/)]);
  });

  it('no such map is an error that says which there are', async () => {
    await expect(openHost({ wad, store: new MemoryRunStore() }).start('E1M1', sk_hard)).rejects.toThrow(/no E1M1; it has MAP01/);
  });

  describe('as a program of its own, over stdio', () => {
    let runs = '';
    beforeAll(() => {
      runs = mkdtempSync(join(tmpdir(), 'runs-'));
    });
    afterAll(() => {
      rmSync(runs, { recursive: true });
    });
    const tsx = join(ROOT, 'node_modules', '.bin', 'tsx');

    it('starts from any folder, plays a turn, and writes it down', async () => {
      const client = new Client({ name: 'test', version: '1' });
      clients.push(client);
      await client.connect(new StdioClientTransport({ command: tsx, args: [SERVER, wadPath, 'MAP01'], cwd: tmpdir(), env: { ...process.env as Record<string, string>, MCP_DOOM_RUNS: runs, MCP_DOOM_PORT: '0' }, stderr: 'ignore' }));
      expect((await call(client, 'play', { slip: 'forward 20' })).text).toMatch(/^ran all 20 tics\n\nhealth 100/);
      const [id] = readdirSync(runs);
      expect(readFileSync(join(runs, id!, 'journal.jsonl'), 'utf8')).toMatch(/"kind":"place"/);
    }, 30_000);

    it('with no map, the agent waits while the user picks one', async () => {
      const client = new Client({ name: 'test', version: '1' });
      clients.push(client);
      await client.connect(new StdioClientTransport({ command: tsx, args: [SERVER, wadPath], env: { ...process.env as Record<string, string>, MCP_DOOM_RUNS: runs, MCP_DOOM_PORT: '0' }, stderr: 'ignore' }));
      const { text } = await call(client, 'look');
      const url = /control room, at (http:\/\/localhost:\d+)/.exec(text)![1]!;
      const status = call(client, 'status', { model: 'claude-opus-5-6' });
      expect((await fetch(`${url}/src/platform/browser/control/live.ts`)).headers.get('content-type')).toMatch(/javascript/); // Vite's part
      expect((await fetch(`${url}/start`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"map":"MAP02","skill":3}' })).status).toBe(204);
      expect((await status).text).toBe('MAP02, difficulty 4 of 5\nattempt 1: playing, 0 tics in');
    }, 30_000);

    it('says nothing on stdout but the protocol; people read stderr', async () => {
      const child = spawn(tsx, [SERVER, wadPath, 'MAP01'], { env: { ...process.env, MCP_DOOM_RUNS: runs, MCP_DOOM_PORT: '0' } });
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
      const request = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };
      child.stdin.end(`${JSON.stringify(request)}\n`);
      const code = await new Promise((resolve) => child.on('close', resolve));
      expect(code).toBe(0); // it leaves when the agent's program does
      const lines = out.trim().split('\n');
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0]!)).toMatchObject({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'mcp-doom' } } });
      expect(err).toMatch(/control room is at http:\/\/localhost:\d+\n/);
    }, 30_000);

    it('a bad start says why, on stderr, and fails', async () => {
      const child = spawn(tsx, [SERVER, 'no-such.wad']);
      let err = '';
      child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
      expect(await new Promise((resolve) => child.on('close', resolve))).toBe(1);
      expect(err).toMatch(/no-such.wad not found/);
    }, 30_000);
  });
});
