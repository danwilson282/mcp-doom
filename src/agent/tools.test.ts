import { describe, expect, it } from '@jest/globals';
import type { MapSpec } from '../../test/helpers/mapBuilder';
import { specRun } from '../../test/helpers/specRun';
import { TWO_ROOM_MAP } from '../../test/helpers/twoRoomMap';
import { sk_medium } from '../core/game';
import { FREEDOOM_LOOKS } from './config/looks';
import { Journal } from './journal';
import { type Loadout, loadoutFor } from './loadout';
import { callTool, createTools, inputSchema, type Table } from './tools';

const KIT: Loadout = { ...loadoutFor('MAP04', sk_medium), armor: { type: 0, points: 0 } };
const IMP = 3001;

interface Setup {
  angle?: number;
  things?: MapSpec['things'];
  floor?: number;
  line?: number;
}

/** A game set out for an agent, on the two rooms, level. */
function table({ angle = 90, things = [], floor = 0, line = 0 }: Setup = {}): Table & { saves: () => number } {
  const run = specRun(
    {
      ...TWO_ROOM_MAP,
      sectors: [{ ...TWO_ROOM_MAP.sectors[0], special: floor, floorpic: 'NUKAGE1' }, { ...TWO_ROOM_MAP.sectors[1], floor: 0 }],
      linedefs: TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, special: line } : l)),
      things: [{ x: 64, y: 64, angle, type: 1 }, ...things],
    },
    KIT,
  );
  let saves = 0;
  return {
    run,
    journal: new Journal(run, FREEDOOM_LOOKS),
    look: () => `the view at ${run.attempts.at(-1)!.tics}`,
    map: 'MAP01',
    skill: sk_medium,
    save: async () => {
      saves++;
    },
    saves: () => saves,
  };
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
  const tools = createTools(table());

  it('is these four, and nothing to choose a map, restart, cheat, save or load with', () => {
    expect(tools.map(({ name }) => name)).toEqual(['status', 'play', 'look', 'history']);
    const words = JSON.stringify(tools.map((tool) => [tool.name, tool.description, inputSchema(tool)]));
    expect(words).not.toMatch(/snapshot|restore|cheat|menu|new game/i);
  });

  it('inputs as JSON Schema, for whoever connects us', () => {
    expect(inputSchema(tools[1]!)).toEqual({
      type: 'object',
      properties: { slip: { type: 'string', description: expect.any(String) } },
      required: ['slip'],
      additionalProperties: false,
    });
    expect(inputSchema(tools[3]!)).toMatchObject({ properties: { attempt: { type: 'integer' }, page: { type: 'integer' } }, required: [] });
  });
});

describe('play', () => {
  it('says how long it ran, why it stopped, and what there is to see', async () => {
    const it = table();
    const tools = createTools(it);
    expect(await ask(tools, 'play', { slip: 'wait 5' })).toBe('ran all 5 tics\n\nthe view at 5');
    expect(it.saves()).toBe(1);
    expect(it.journal.events.at(-1)).toMatchObject({ kind: 'place', tic: 5 });
  });

  it.each([
    ['a monster', { things: [{ x: 200, y: 64, angle: 0, type: IMP, options: 7 }] }, 'right 90, wait 9', 'ran 7 of 22 tics, then stopped: a creature came into view'],
    ['too long with one in view', { angle: 0, things: [{ x: 200, y: 64, angle: 0, type: IMP, options: 7 }] }, 'wait 40', 'ran 17 of 40 tics, then stopped: a turn can’t be longer with a creature in view'],
    ['hurt', { floor: 7 }, 'wait 40', 'ran 1 of 40 tics, then stopped: hurt 5 by standing in green liquid'],
  ])('stopped by %s', async (_, setup, slip, says) => {
    expect((await ask(createTools(table(setup)), 'play', { slip })).split('\n')[0]).toBe(says);
  });

  it('a death ends it, and what then is up to the user', async () => {
    const it = table({ floor: 16 });
    const tools = createTools(it);
    let text = '';
    while (it.run.state === 'playing') text = await ask(tools, 'play', { slip: 'wait 70' });
    expect(text).toBe('You died after 129 tics: hurt 20 by standing in green liquid.\nOnly the user can start another attempt. Tell them how it went, and wait.');
    for (const name of ['play', 'look']) expect(await mistake(tools, name, name === 'play' ? { slip: 'wait 5' } : {})).toMatch(/^You died after 129 tics/);
    expect(await ask(tools, 'history')).toMatch(/^attempt 1, died/);
  });

  it('so does the exit', async () => {
    const tools = createTools(table({ angle: 0, line: 52 }));
    expect(await ask(tools, 'play', { slip: 'forward 60' })).toMatch(/^You finished the level in \d+ tics, with 100 health\. Well played!/);
    expect(await mistake(tools, 'play', { slip: 'wait 5' })).toMatch(/^You finished/);
  });
});

describe('the others', () => {
  it('status: which map, how hard, how it’s going', async () => {
    const tools = createTools(table());
    await ask(tools, 'play', { slip: 'wait 5' });
    expect(await ask(tools, 'status')).toBe('MAP01, difficulty 3 of 5\nattempt 1: playing, 5 tics in');
  });

  it('look: the view again, and no time passes', async () => {
    const it = table();
    const tools = createTools(it);
    expect(await ask(tools, 'look')).toBe('the view at 0');
    expect(it.run.attempts[0]!.tics).toBe(0);
    expect(it.saves()).toBe(0);
  });

  it('history: catch me up, or one attempt, a page at a time', async () => {
    const tools = createTools(table());
    await ask(tools, 'play', { slip: 'wait 5' });
    expect(await ask(tools, 'history')).toMatch(/^attempt 1, playing/);
    expect(await ask(tools, 'history', { attempt: 1 })).toMatch(/^attempt 1, page 1 of 1/);
    expect(await mistake(tools, 'history', { attempt: 7 })).toBe('there’s no attempt 7: there’s been 1');
    expect(await mistake(tools, 'history', { page: 2 })).toBe('"page" needs an "attempt" to go with it');
  });
});

describe('mistakes come back as advice, and cost nothing', () => {
  const it2 = table();
  const tools = createTools(it2);
  it.each([
    ['play', { slip: 'jump 5' }, /^step 1: there's no action called "jump"; use forward, back/],
    ['play', {}, /^play needs "slip"/],
    ['play', { slip: 5 }, /^"slip" must be text, not 5/],
    ['play', { slip: 'wait 5', cheat: true }, /^play has no input called "cheat"; it takes slip/],
    ['play', 'wait 5', /^the inputs must be an object/],
    ['play', null, /^the inputs must be an object/],
    ['history', { attempt: 1.5 }, /^"attempt" must be a whole number, not 1.5/],
    ['look', { far: true }, /^look has no input called "far"; it takes none/],
    ['restart', {}, /^there's no tool called "restart"; use status, play, look, history/],
  ])('%s %j', async (name, input, says) => {
    expect(await mistake(tools, name, input)).toMatch(says);
    expect(it2.run.attempts).toEqual([{ number: 1, tics: 0, state: 'playing' }]);
  });
});

