// One script for both adapters, MCP and WebMCP: what they answer has to be the same. No Jest in here, so that Playwright can use it too.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Host } from '../../src/agent/host';
import { createServer } from '../../src/platform/mcp/server';

/** A run's worth of calls, mistakes included, on MAP01. */
export const SCRIPT: readonly (readonly [tool: string, inputs: Record<string, unknown>])[] = [
  ['status', { model: 'claude-opus-5-6', effort: 'high' }],
  ['look', {}],
  ['play', { slip: 'forward 30', say: 'Here we go!' }],
  ['play', { slip: 'jump 5' }], // no such action
  ['play', { slip: 'forward 30' }],
  ['play', { slip: 'use, wait 30', learned: 'doors open with use' }],
  ['play', { slip: 'right 20 + fire 9' }],
  ['play', {}], // no slip
  ['comment', { say: 'Rude!' }],
  ['history', {}],
  ['history', { attempt: 1 }],
  ['status', {}],
];

/** What the MCP server answers to `SCRIPT`, for a host with a game set out. */
export async function repliesOverMcp(host: Host): Promise<string[]> {
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([createServer(host).connect(ours), client.connect(theirs)]);
  const replies: string[] = [];
  for (const [name, inputs] of SCRIPT) {
    const { content } = await client.callTool({ name, arguments: inputs });
    replies.push((content as { text: string }[])[0]!.text);
  }
  await client.close();
  return replies;
}
