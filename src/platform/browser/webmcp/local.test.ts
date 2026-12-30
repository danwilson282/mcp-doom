import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { shortWad } from '../../../../test/helpers/shortWad';
import { openHost } from '../../../agent/openHost';
import { wadHash } from '../../../agent/recording';
import { MemoryRunStore } from '../../../agent/runStore';
import { sk_medium } from '../../../core/game';
import type { RoomMessage } from '../control/backend';
import { localBackend } from './local';

describeIfWad('freedoom2.wad', 'localBackend', (wadPath) => {
  const wad = shortWad(wadPath);
  const open = () => {
    const store = new MemoryRunStore();
    const host = openHost({ wad, store });
    return { host, backend: localBackend({ host, store, wad, maps: ['MAP01'] }) };
  };

  it('says hello, then what happens, as the server does', async () => {
    const { host, backend } = open();
    const heard: RoomMessage[] = [];
    backend.connect((message) => heard.push(message), () => {});
    expect(heard).toEqual([{ type: 'hello', maps: ['MAP01'], wad: wadHash(wad) }]);
    await backend.start('MAP01', sk_medium);
    await host.play('wait 5');
    expect(heard.map(({ type }) => type)).toEqual(['hello', 'attempt', 'turn']);
  });

  it('a finished run has a recording, results and a place on the leaderboard', async () => {
    const { host, backend } = open();
    await backend.identify({ model: 'claude-opus-5-6', effort: 'high' });
    await backend.start('MAP01', sk_medium);
    for (const slip of ['wait 45', 'wait 40, fire 10', 'forward 35 + fire']) await host.play(slip);
    expect(host.state).toBe('completed');
    const [info] = await backend.recordings();
    expect(info).toMatchObject({ map: 'MAP01', attempt: 1, state: 'completed' });
    expect(await backend.recording(info!)).toMatchObject({ state: 'completed', wad: wadHash(wad) });
    const agent = { model: 'Opus 5.6', effort: 'high' };
    expect(await backend.results(info!)).toEqual({ results: host.results, agent });
    expect(await backend.leaderboard()).toEqual([{ agent, map: 'MAP01', skill: sk_medium, result: { score: host.results!.score.total, mark: host.results!.score.mark } }]);
  });

  it('a decision that can’t be made now says why', async () => {
    const { backend } = open();
    await expect(backend.abandon()).rejects.toThrow(/no attempt is being played/);
    await expect(backend.restart()).rejects.toThrow(/only a death/);
  });
});

describe('the control room’s markup', () => {
  // The WebMCP page borrows it (webmcp/main.ts).
  it('has its style, its panel and its stage', () => {
    const html = readFileSync(new URL('../control/index.html', import.meta.url), 'utf8');
    for (const part of ['<style>', '<main id="stage">', '<aside id="panel">', '<h1>']) expect(html).toContain(part);
  });
});
