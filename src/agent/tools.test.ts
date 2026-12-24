import { describe, expect, it } from '@jest/globals';
import type { MapSpec } from '../../test/helpers/mapBuilder';
import { specRun } from '../../test/helpers/specRun';
import { TWO_ROOM_MAP } from '../../test/helpers/twoRoomMap';
import { sk_medium, stateHash } from '../core/game';
import { FREEDOOM_LOOKS } from './config/looks';
import { Host, type HostOptions } from './host';
import { Journal } from './journal';
import { type Loadout, loadoutFor } from './loadout';
import { mapPicture } from './pictures';
import type { Results } from './score';
import { callTool, createTools, inputSchema } from './tools';

const KIT: Loadout = { ...loadoutFor('MAP04', sk_medium), armor: { type: 0, points: 0 } };
const IMP = 3001;

interface Setup {
  angle?: number;
  things?: MapSpec['things'];
  floor?: number;
  line?: number;
}

/** An agent at a game on the two rooms, made level. */
async function seat({ angle = 90, things = [], floor = 0, line = 0 }: Setup = {}, options: Partial<HostOptions> = {}): Promise<{ host: Host; tools: ReturnType<typeof createTools>; saves: () => number; saved: () => Results | null }> {
  let saves = 0;
  let saved: Results | null = null;
  const spec = {
    ...TWO_ROOM_MAP,
    sectors: [{ ...TWO_ROOM_MAP.sectors[0], special: floor, floorpic: 'NUKAGE1' }, { ...TWO_ROOM_MAP.sectors[1], floor: 0 }],
    linedefs: TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, special: line } : l)),
    things: [{ x: 64, y: 64, angle, type: 1 }, ...things],
  };
  const host = new Host({
    where: () => 'at the desk',
    open: async (map, skill) => {
      const run = specRun(spec, KIT, skill);
      return {
        run,
        journal: new Journal(run, FREEDOOM_LOOKS),
        look: () => `the view at ${run.attempts.at(-1)!.tics}`,
        screenshot: (size) => ({ width: size === 'small' ? 1 : 2, height: 1, pixels: new Uint8Array(size === 'small' ? 1 : 2), palette: new Uint8Array(768) }),
        mapPicture: () => mapPicture(run.game, new Uint8Array(768)),
        snapshot: () => ({ map, skill, nomonsters: false, loadout: KIT, cmds: [], hash: stateHash(run.game) }),
        map,
        skill,
        save: async (results) => {
          saves++;
          saved = results;
        },
      };
    },
    ...options,
  });
  await host.start('MAP01', sk_medium);
  return { host, tools: createTools(host), saves: () => saves, saved: () => saved };
}
const ask = async (tools: ReturnType<typeof createTools>, name: string, input: unknown = {}) => {
  const { text, isError } = await callTool(tools, name, input);
  expect(isError).toBe(false);
  return text;
};
const mistake = async (tools: ReturnType<typeof createTools>, name: string, input: unknown) => {
  const { text, isError } = await callTool(tools, name, input);
  expect(isError).toBe(true);
  return text;
};

describe('the menu', () => {
  const tools = createTools(new Host({ open: () => Promise.reject(new Error('not here')) }));

  it('is these seven, and nothing to choose a map, restart, cheat, save or load with', () => {
    expect(tools.map(({ name }) => name)).toEqual(['status', 'play', 'comment', 'look', 'screenshot', 'map', 'history']);
    const words = JSON.stringify(tools.map((tool) => [tool.name, tool.description, inputSchema(tool)]));
    expect(words).not.toMatch(/snapshot|restore|cheat|menu|new game/i);
  });

  it('inputs as JSON Schema, for whoever connects us', () => {
    expect(inputSchema(tools[1]!)).toEqual({
      type: 'object',
      properties: { slip: { type: 'string', description: expect.any(String) }, say: { type: 'string', description: expect.any(String) }, learned: { type: 'string', description: expect.any(String) } },
      required: ['slip'],
      additionalProperties: false,
    });
    expect(inputSchema(tools[4]!)).toMatchObject({ properties: { size: { type: 'string', enum: ['original', 'small'] } }, required: [] });
    expect(inputSchema(tools[6]!)).toMatchObject({ properties: { attempt: { type: 'integer' }, page: { type: 'integer' } }, required: [] });
  });
});

describe('play', () => {
  it('says how long it ran, why it stopped, and what there is to see', async () => {
    const { host, tools, saves } = await seat();
    expect(await ask(tools, 'play', { slip: 'wait 5' })).toBe('ran all 5 tics\n\nthe view at 5');
    expect(saves()).toBe(1);
    expect(host.table!.journal.events.at(-1)).toMatchObject({ kind: 'place', tic: 5 });
  });

  it.each([
    ['a monster', { things: [{ x: 200, y: 64, angle: 0, type: IMP, options: 7 }] }, 'right 90, wait 9', 'ran 7 of 22 tics, then stopped: a creature came into view'],
    ['too long with one in view', { angle: 0, things: [{ x: 200, y: 64, angle: 0, type: IMP, options: 7 }] }, 'wait 40', 'ran 17 of 40 tics, then stopped: a turn can’t be longer with a creature in view'],
    ['hurt', { floor: 7 }, 'wait 40', 'ran 1 of 40 tics, then stopped: hurt 5 by standing in green liquid'],
  ])('stopped by %s', async (_, setup, slip, says) => {
    expect((await ask((await seat(setup)).tools, 'play', { slip })).split('\n')[0]).toBe(says);
  });

  it('a death ends it, and what then is up to the user', async () => {
    const { host, tools } = await seat({ floor: 16 });
    let text = '';
    while (host.state === 'playing') text = await ask(tools, 'play', { slip: 'wait 70' });
    expect(text).toMatch(/^You died after 129 tics: hurt 20 by standing in green liquid\.\nWhether you get another attempt is up to the user, at the desk\. .*call "status" to wait/);
    for (const name of ['play', 'look']) expect(await mistake(tools, name, name === 'play' ? { slip: 'wait 5' } : {})).toMatch(/^You died after 129 tics/);
    expect(await ask(tools, 'history')).toMatch(/^attempt 1, died/);
  });

  it('so does the exit', async () => {
    const { tools, host, saved } = await seat({ angle: 0, line: 52 });
    await ask(tools, 'look');
    const over = await ask(tools, 'play', { slip: 'forward 60' });
    expect(over).toMatch(/^You finished the level! Your score is 100: 100 out of 100 for how you played, x 1\.00 for how hard it was\.\n/);
    expect(over).toContain('\nkills: 0 of 0 (45 of 45)\n');
    expect(over).toContain('\ntool calls: 2\n'); // this one, and the look before it
    expect(host.results).toMatchObject({ score: { total: 100 }, attempts: 1, calls: 2 });
    expect(saved()).toEqual(host.results);
    // It's settled: asking again doesn't change it.
    expect(await mistake(tools, 'play', { slip: 'wait 5' })).toBe(over);
    expect(await ask(tools, 'status')).toMatch(/score: 100$/);
    expect(over.length).toBeLessThan(600);
  });
});

describe('the others', () => {
  it('status: which map, how hard, how it’s going', async () => {
    const { tools } = await seat();
    await ask(tools, 'play', { slip: 'wait 5' });
    expect(await ask(tools, 'status')).toBe('MAP01, difficulty 3 of 5\nattempt 1: playing, 5 tics in');
  });

  it('look: the view again, and no time passes', async () => {
    const { host, tools, saves } = await seat();
    expect(await ask(tools, 'look')).toBe('the view at 0');
    expect(host.table!.run.attempts[0]!.tics).toBe(0);
    expect(saves()).toBe(0);
  });

  it('a comment and a lesson go along with a turn, and the lesson comes back', async () => {
    const { host, tools, saves } = await seat();
    await ask(tools, 'play', { slip: 'wait 5', say: 'ooh!', learned: 'the first room is empty' });
    expect(host.table!.journal.events).toContainEqual({ attempt: 1, tic: 0, kind: 'said', text: 'ooh!' });
    expect(await ask(tools, 'history')).toContain('the first room is empty');
    expect(saves()).toBe(1);
  });

  it('comment: without moving, and after a death too', async () => {
    const { host, tools, saves } = await seat({ floor: 16 });
    expect(await ask(tools, 'comment', { say: 'where am I?' })).toBe('noted');
    expect(saves()).toBe(1);
    expect(host.table!.run.attempts[0]!.tics).toBe(0);
    while (host.state === 'playing') await ask(tools, 'play', { slip: 'wait 70' });
    await ask(tools, 'comment', { learned: 'the green stuff hurts' });
    expect(await ask(tools, 'history')).toContain('the green stuff hurts');
    expect(await mistake(tools, 'comment', {})).toMatch(/^comment needs something to "say", something "learned", or both/);
  });

  it('a comment too long is cut, and the agent told', async () => {
    const { tools } = await seat();
    expect(await ask(tools, 'comment', { say: 'x'.repeat(200) })).toBe('noted, but only the first 140 characters of each');
  });

  it('screenshot: the picture, original unless you say; no time passes', async () => {
    const { host, tools } = await seat();
    expect(await callTool(tools, 'screenshot', {})).toMatchObject({ isError: false, picture: { width: 2 }, text: expect.stringMatching(/./) });
    expect(await callTool(tools, 'screenshot', { size: 'small' })).toMatchObject({ picture: { width: 1 } });
    expect(await callTool(tools, 'look', {})).not.toHaveProperty('picture');
    expect(host.table!.run.attempts[0]!.tics).toBe(0);
  });

  it('map: the picture, and how to read it', async () => {
    const { tools } = await seat();
    const { text, picture } = await callTool(tools, 'map', {});
    expect(picture).toMatchObject({ width: 320, height: 200 });
    expect(text).toMatch(/^north is up, .*: the picture is \d+ units across/);
  });

  it('either still works after a death: to see what went wrong', async () => {
    const { host, tools } = await seat({ floor: 16 });
    while (host.state === 'playing') await ask(tools, 'play', { slip: 'wait 70' });
    for (const name of ['screenshot', 'map']) expect(await callTool(tools, name, {})).toMatchObject({ isError: false });
  });

  it('history: catch me up, or one attempt, a page at a time', async () => {
    const { tools } = await seat();
    await ask(tools, 'play', { slip: 'wait 5' });
    expect(await ask(tools, 'history')).toMatch(/^attempt 1, playing/);
    expect(await ask(tools, 'history', { attempt: 1 })).toMatch(/^attempt 1, page 1 of 1/);
    expect(await mistake(tools, 'history', { attempt: 7 })).toBe('there’s no attempt 7: there’s been 1');
    expect(await mistake(tools, 'history', { page: 2 })).toBe('"page" needs an "attempt" to go with it');
  });
});

describe('while it’s the user’s move', () => {
  it('before a game: every tool says who to wait for', async () => {
    const tools = createTools(new Host({ where: () => 'at the desk', open: () => Promise.reject(new Error('not here')) }));
    for (const [name, input] of [['status', {}], ['look', {}], ['screenshot', {}], ['map', {}], ['history', {}], ['play', { slip: 'wait 5' }]] as const) {
      expect(await mistake(tools, name, input)).toMatch(/^There's no game yet: the user picks the level, at the desk\./);
    }
  });

  it('after a death: status waits, and says when there’s another attempt', async () => {
    let gaveUp = false;
    const { host, tools } = await seat({ floor: 16 }, { hold: (decided) => (gaveUp ? Promise.resolve() : decided) });
    const die = async (): Promise<void> => {
      while (host.state === 'playing') await ask(tools, 'play', { slip: 'wait 70' });
    };
    await die();
    const answer = ask(tools, 'status');
    await host.restart();
    expect(await answer).toBe('MAP01, difficulty 3 of 5\nattempt 1: died, 129 tics\nattempt 2: playing, 0 tics in');
    await die();
    gaveUp = true; // they've gone for lunch
    expect(await ask(tools, 'status')).toMatch(/attempt 2: died, \d+ tics\nThe user hasn't decided yet.*at the desk\. Call "status" again/);
  });
});

describe('mistakes come back as advice, and cost nothing', () => {
  it.each([
    ['play', { slip: 'jump 5' }, /^step 1: there's no action called "jump"; use forward, back/],
    ['play', {}, /^play needs "slip"/],
    ['play', { slip: 5 }, /^"slip" must be text, not 5/],
    ['play', { slip: 'wait 5', cheat: true }, /^play has no input called "cheat"; it takes slip, say, learned/],
    ['play', 'wait 5', /^the inputs must be an object/],
    ['play', null, /^the inputs must be an object/],
    ['history', { attempt: 1.5 }, /^"attempt" must be a whole number, not 1.5/],
    ['screenshot', { size: 'huge' }, /^"size" must be original or small, not "huge"/],
    ['look', { far: true }, /^look has no input called "far"; it takes none/],
    ['restart', {}, /^there's no tool called "restart"; use status, play, comment, look, screenshot, map, history/],
  ])('%s %j', async (name, input, says) => {
    const { host, tools } = await seat();
    expect(await mistake(tools, name, input)).toMatch(says);
    expect(host.table!.run.attempts).toEqual([{ number: 1, tics: 0, state: 'playing' }]);
  });
});

