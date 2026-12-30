import { afterEach, describe, expect, it } from '@jest/globals';
import { request } from 'node:http';
import { INFO, recordingOf, RESULTS } from '../../../test/helpers/runFixtures';
import { specRun } from '../../../test/helpers/specRun';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { FREEDOOM_LOOKS } from '../../agent/config/looks';
import { Host } from '../../agent/host';
import { Journal } from '../../agent/journal';
import { wadHash } from '../../agent/recording';
import { MemoryRunStore } from '../../agent/runStore';
import { loadoutFor } from '../../agent/loadout';
import { stateHash } from '../../core/game';
import type { RoomMessage } from '../browser/control/backend';
import { type ControlRoom, openControlRoom } from './controlRoom';

const WAD = new TextEncoder().encode('IWAD').buffer;
const rooms: ControlRoom[] = [];
afterEach(async () => {
  await Promise.all(rooms.splice(0).map((room) => room.close()));
});

/** A control room for a game whose floor kills. */
async function open(port = 0): Promise<{ room: ControlRoom; host: Host; store: MemoryRunStore }> {
  const store = new MemoryRunStore();
  const host = new Host({
    open: async (map, skill) => {
      const loadout = loadoutFor(map, skill);
      const run = specRun({ ...TWO_ROOM_MAP, sectors: TWO_ROOM_MAP.sectors.map((s) => ({ ...s, special: 16 })), things: [{ x: 64, y: 64, angle: 90, type: 1 }] }, loadout, skill);
      const snapshot = () => ({ map, skill, nomonsters: false, loadout, cmds: [], hash: stateHash(run.game) });
      const picture = { width: 0, height: 0, pixels: new Uint8Array(), palette: new Uint8Array(768) };
      return { run, journal: new Journal(run, FREEDOOM_LOOKS), look: () => '', screenshot: () => picture, mapPicture: () => ({ picture, across: 0 }), snapshot, map, skill, save: async () => {} };
    },
  });
  const room = await openControlRoom({ host, store, wad: WAD, maps: ['MAP01', 'MAP02'], port, pages: (_, res) => void res.writeHead(404).end() });
  rooms.push(room);
  return { room, host, store };
}
const post = (room: ControlRoom, path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(room.url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

/** Reads events as a page does. */
async function listen(room: ControlRoom): Promise<{ next: () => Promise<RoomMessage> }> {
  const response = await fetch(`${room.url}/events`);
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  return {
    next: async () => {
      while (!text.includes('\n\n')) {
        const { value, done } = await reader.read();
        if (done) throw new Error('the stream ended');
        text += value;
      }
      const at = text.indexOf('\n\n');
      const message = JSON.parse(text.slice('data: '.length, at)) as RoomMessage;
      text = text.slice(at + 2);
      return message;
    },
  };
}

describe('the control room', () => {
  it('start, watch, restart', async () => {
    const { room, host } = await open();
    const page = await listen(room);
    expect(await page.next()).toEqual({ type: 'hello', maps: ['MAP01', 'MAP02'], wad: wadHash(WAD) });
    expect((await post(room, '/start', { map: 'MAP02', skill: 3 })).status).toBe(204);
    expect(await page.next()).toMatchObject({ type: 'attempt', start: { map: 'MAP02', skill: 3 } });
    await host.play('wait 1');
    expect(await page.next()).toMatchObject({ type: 'turn', slip: 'wait 1' });
    while (host.state === 'playing') await host.play('wait 70');
    expect((await post(room, '/restart')).status).toBe(204);
    expect(host.table!.run.attempts).toHaveLength(2);
  });

  it('abandon', async () => {
    const { room, host } = await open();
    expect((await post(room, '/abandon')).status).toBe(409);
    await host.start('MAP02', 3);
    expect((await post(room, '/abandon')).status).toBe(204);
    expect(host.state).toBe('abandoned');
  });

  it('the user can say who’s playing', async () => {
    const { room, host } = await open();
    const page = await listen(room);
    await page.next();
    expect((await post(room, '/agent', { model: 'claude-opus-5-6', effort: 'high' })).status).toBe(204);
    expect(host.agent).toEqual({ model: 'Opus 5.6', effort: 'high' });
    expect(await page.next()).toEqual({ type: 'agent', agent: host.agent });
    expect((await post(room, '/agent', { model: 5 })).status).toBe(400);
  });

  it('a page opened late gets the attempt so far', async () => {
    const { room, host } = await open();
    await host.start('MAP01', 2);
    await host.play('wait 1');
    const page = await listen(room);
    expect((await page.next()).type).toBe('hello');
    expect(await page.next()).toMatchObject({ type: 'attempt', attempts: [{ number: 1, tics: 1 }] });
  });

  it('serves the page, and the WAD it needs', async () => {
    const { room } = await open();
    const page = await fetch(room.url);
    expect(page.headers.get('content-type')).toMatch(/text\/html/);
    expect(await page.text()).toContain('control/main.ts');
    expect(await (await fetch(`${room.url}/wad`)).text()).toBe('IWAD');
    expect((await fetch(`${room.url}/nothing`)).status).toBe(404);
  });

  it('serves a page for the user to play on themselves', async () => {
    const { room } = await open();
    const page = await fetch(`${room.url}/play`);
    expect(page.headers.get('content-type')).toMatch(/text\/html/);
    expect(await page.text()).toContain('play/main.ts');
  });

  it('lists the recordings, and gives you one', async () => {
    const { room, store } = await open();
    expect(await (await fetch(`${room.url}/recordings`)).json()).toEqual([]);
    const run = await store.create(INFO);
    const recording = { ...recordingOf(1, 5), wad: wadHash(WAD) };
    await store.saveRecording(run, recording);
    await store.saveRecording(await store.create(INFO), recordingOf(1, 5)); // on another WAD: not listed
    expect(await (await fetch(`${room.url}/recordings`)).json()).toEqual([expect.objectContaining({ run, attempt: 1, tics: 5 })]);
    expect(await (await fetch(`${room.url}/recording?run=${run}&attempt=1`)).json()).toEqual(recording);
    const missing = await fetch(`${room.url}/recording?run=${run}&attempt=2`);
    expect([missing.status, await missing.text()]).toEqual([404, 'no recording of attempt 2']);
    expect((await fetch(`${room.url}/recording`)).status).toBe(404);
  });

  it('gives you a finished run’s results, and null for one that wasn’t', async () => {
    const { room, store } = await open();
    const run = await store.create(INFO);
    const results = async () => (await fetch(`${room.url}/results?run=${run}`)).json() as Promise<unknown>;
    expect(await results()).toEqual({ results: null, agent: { model: null, effort: null } });
    await store.saveResults(run, RESULTS);
    await store.saveAgent(run, { model: 'Opus 5.6', effort: null });
    expect(await results()).toEqual({ results: RESULTS, agent: { model: 'Opus 5.6', effort: null } });
    // And the leaderboard has it, once there's a recording to say which WAD it was.
    expect(await (await fetch(`${room.url}/leaderboard`)).json()).toEqual([]);
    await store.saveRecording(run, { ...recordingOf(1, 5), wad: wadHash(WAD) });
    expect(await (await fetch(`${room.url}/leaderboard`)).json()).toMatchObject([{ agent: { model: 'Opus 5.6' }, map: 'MAP01', result: { score: RESULTS.score.total } }]);
    expect((await fetch(`${room.url}/results?run=nope`)).status).toBe(404);
  });

  it('a decision that can’t be made says why', async () => {
    const { room, host } = await open();
    const refused = async (path: string, body?: unknown) => {
      const response = await post(room, path, body);
      return [response.status, await response.text()];
    };
    expect(await refused('/restart')).toEqual([409, 'only a death or an abandoned attempt can be restarted']);
    expect(await refused('/start', { map: 'MAP07', skill: 2 })).toEqual([400, 'no such map or difficulty']);
    expect(await refused('/start', { map: 'MAP01', skill: 9 })).toEqual([400, 'no such map or difficulty']);
    expect(await refused('/start', null)).toEqual([400, 'no such map or difficulty']);
    expect(await refused('/start', 'x'.repeat(5000))).toEqual([400, 'too long']);
    await host.start('MAP01', 2);
    expect(await refused('/start', { map: 'MAP01', skill: 2 })).toEqual([409, 'the agent is still playing']);
  });
});

describe('who may knock', () => {
  it('not another website, whether it asks openly or pretends to be us', async () => {
    const { room, host } = await open();
    expect((await post(room, '/start', { map: 'MAP01', skill: 2 }, { origin: 'https://example.com' })).status).toBe(403);
    // A form can post across sites without asking first, but not as JSON.
    expect((await post(room, '/start', { map: 'MAP01', skill: 2 }, { 'content-type': 'text/plain' })).status).toBe(403);
    // A site can point its own name at this computer (DNS rebinding): the name gives it away.
    const status = await new Promise((resolve, reject) => {
      request(`${room.url}/wad`, { headers: { host: 'example.com' } }, (res) => resolve(res.resume().statusCode)).on('error', reject).end();
    });
    expect(status).toBe(403);
    expect(host.state).toBe('choosing');
    expect((await post(room, '/start', { map: 'MAP01', skill: 2 }, { origin: room.url })).status).toBe(204);
  });

  it('listens to this computer only', async () => {
    const { room } = await open();
    expect(room.address).toBe('127.0.0.1');
  });
});

it('if the port is taken, it finds another', async () => {
  const { room } = await open();
  const second = await open(Number(new URL(room.url).port));
  expect(second.room.url).not.toBe(room.url);
  expect((await fetch(`${second.room.url}/wad`)).ok).toBe(true);
});
