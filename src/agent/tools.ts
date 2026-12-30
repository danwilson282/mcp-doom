// What an agent can do, as a list of tools: a name, a description, the
// inputs, and a function that answers in text, or with a picture. This is the whole of an
// agent's reach. It knows nothing of MCP: whatever connects an agent (the
// MCP server; a web page, Lesson 71) lists these and passes calls through.
//
// What's not here is on purpose: no tool picks a map, starts another
// attempt, cheats, or saves and goes back. Those are the user's, or nobody's.
import { CLEAR_TURNS, ERROR_CHARS, NOTE_CHARS, STATUS_ATTEMPTS } from './config/limits';
import { attemptPage, catchUp } from './history';
import type { Host, Table } from './host';
import type { Journal, Notes } from './journal';
import { type Picture, SCREENSHOT_SIZES } from './pictures';
import { markText, type Results, resultRows } from './score';
import type { TurnResult } from './turn';
import { monstersInView } from './view/things';

interface Input {
  readonly type: 'string' | 'integer';
  /** For the agent, as the tool's own is. */
  readonly description: string;
  readonly required?: boolean;
  /** The only values it can have. */
  readonly choices?: readonly string[];
}

/** What a tool answers: words, and perhaps a picture that goes with them. */
type Said = string | { readonly text: string; readonly picture: Picture };

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly inputs: Readonly<Record<string, Input>>;
  /** Whether it answers with a picture, for adapters that can't pass one on. */
  readonly picture?: true;
  /** Given inputs that have been checked. A mistake throws, with a message that says what to do instead. */
  readonly run: (inputs: Readonly<Record<string, string | number | undefined>>) => Said | Promise<Said>;
}

/** An answer, or what was wrong with the question. */
export interface Answer {
  readonly text: string;
  readonly picture?: Picture;
  readonly isError: boolean;
}

/** The last thing that hurt the player: "hurt 12 by brown spiky creature". */
function lastHurt({ events }: Journal): string {
  const hurt = events.findLast((event) => event.kind === 'hurt');
  return hurt?.kind === 'hurt' ? `hurt ${hurt.amount} by ${hurt.by}` : 'hurt';
}

/** What an agent does while the user makes up their mind. */
const WAIT = 'Then call "status" to wait for them: it answers as soon as they decide, or says they haven\'t yet. Keep asking, unless they say to stop.';

/** What to tell an agent whose attempt is over, or null while it isn't. */
function overText({ run, journal }: Table, results: Results | null, where: string): string | null {
  const { tics, state } = run.attempts.at(-1)!;
  const next = `Whether you get another attempt is up to the user, ${where}. If you learned something, note it with "comment". ${WAIT}`;
  if (state === 'died') return `You died after ${tics} tics: ${lastHurt(journal)}.\n${next}`;
  if (state === 'abandoned') return `The user abandoned this attempt after ${tics} tics.\n${next}`;
  if (results) return [`You finished the level! Your score is ${results.score.total}: ${markText(results.score)}.`, ...resultRows(results).map(([what, how, points]) => `${what}: ${how}${points && ` (${points})`}`), 'There\'s nothing more to do: tell the user how it went.'].join('\n');
  return null;
}

/**
 * Every call sends the agent's whole conversation to its model again. Only
 * the agent, its program or its user can clear that; a server can only ask.
 */
const CLEAR = 'It\'s been a while. If you can clear your context, now is a good time: note anything you\'d miss as "learned", clear, then call "history" and "look".';

/** How long a turn ran, and why it stopped. */
function turnText({ tics, asked, stopped }: TurnResult, journal: Journal): string {
  if (stopped === 'done') return `ran all ${asked} tics`;
  const why = { hurt: lastHurt(journal), monster: 'a creature came into view', limit: 'a turn can’t be longer with a creature in view', died: 'you died', completed: 'you finished the level' }[stopped];
  return `ran ${tics} of ${asked} tics, then stopped: ${why}`;
}

/** The two things an agent can add to a turn, or note on their own. */
const NOTES = {
  say: { type: 'string', description: `A comment for the people watching, up to ${NOTE_CHARS} characters. Every few turns, not every turn.` },
  learned: { type: 'string', description: `Something worth remembering, up to ${NOTE_CHARS} characters. It comes back in "history", in this attempt and later ones.` },
} as const satisfies Record<string, Input>;

/** The notes among a tool's inputs. */
const notesIn = ({ say, learned }: Readonly<Record<string, string | number | undefined>>): Notes => ({
  ...(say !== undefined && { say: String(say) }),
  ...(learned !== undefined && { learned: String(learned) }),
});

/** The tools, for the games `host` sets out. */
export function createTools(host: Host): readonly Tool[] {
  /** The game, if there is one yet. */
  const seated = (): Table => {
    if (host.table) return host.table;
    throw new Error(`There's no game yet: the user picks the level, ${host.where()}. Tell them. ${WAIT}`);
  };
  /** The game, if it's the agent's move. */
  const playing = (): Table => {
    const table = seated();
    const over = overText(table, host.results, host.where());
    if (over) throw new Error(over);
    return table;
  };
  /** Turns since the agent last caught up, and so may have cleared its context. Not by run: a context can outlast one. */
  let turns = 0;
  /** The reminder, if it's due. Not with a creature in view: that's no time to forget things. */
  const reminder = ({ run }: Table): string => {
    if (++turns < CLEAR_TURNS || monstersInView(run.game).length > 0) return '';
    turns = 0;
    return `\n\n${CLEAR}`;
  };
  const tools: Tool[] = [
    {
      name: 'status',
      description: 'Which level you are on, how hard it is, and how each attempt has gone. If the user has something to decide, it waits a while for them. Costs no game time.',
      inputs: {
        model: { type: 'string', description: 'Which model you are. Say it the first time you call this.' },
        effort: { type: 'string', description: 'Your effort or reasoning setting, such as "high". Leave it out if you don\'t know: don\'t guess.' },
      },
      run: async ({ model, effort }) => {
        await host.identify('agent', { ...(model !== undefined && { model: String(model) }), ...(effort !== undefined && { effort: String(effort) }) });
        await host.wait();
        const { map, skill, run } = seated();
        const earlier = run.attempts.length - STATUS_ATTEMPTS;
        const lines = [`${map}, difficulty ${skill + 1} of 5`, ...(earlier > 0 ? [`and ${earlier} earlier`] : []), ...run.attempts.slice(-STATUS_ATTEMPTS).map(({ number, tics, state }) => `attempt ${number}: ${state}, ${tics} tics${state === 'playing' ? ' in' : ''}`)];
        if (host.results) lines.push(`score: ${host.results.score.total}`);
        if (host.agent.model === null) lines.push('Nobody has said which model you are, for the leaderboard: call "status" again with your "model".');
        if (host.lost) lines.push(`The user hasn't decided yet whether you get another attempt, ${host.where()}. Call "status" again to keep waiting.`);
        return lines.join('\n');
      },
    },
    {
      name: 'play',
      description: 'Take a turn: carry out a command slip, then see where that leaves you. The game stands still between turns, so take as long as you like. A turn stops early if you are hurt or a creature comes into view.',
      inputs: { slip: { type: 'string', description: 'What to do, such as "forward 20, left 90 + fire 10, use". A comma means "then", a plus means "at the same time".', required: true }, ...NOTES },
      run: async (inputs) => {
        const table = playing();
        const result = await host.play(String(inputs['slip']), notesIn(inputs));
        return overText(table, host.results, host.where()) ?? `${turnText(result, table.journal)}\n\n${table.look('brief')}${reminder(table)}`;
      },
    },
    {
      name: 'comment',
      description: 'Say something, or note something you learned, without moving. If you are about to take a turn, add it to "play" instead: that saves a call. Costs no game time.',
      inputs: NOTES,
      run: async (inputs) => {
        seated();
        const notes = notesIn(inputs);
        const given = Object.values(notes).filter((text) => text.trim());
        if (given.length === 0) throw new Error('comment needs something to "say", something "learned", or both');
        await host.note(notes);
        return given.some((text) => text.trim().length > NOTE_CHARS) ? `noted, but only the first ${NOTE_CHARS} characters of each` : 'noted';
      },
    },
    {
      name: 'look',
      description: 'See the view without moving, and every weapon you have. Each turn already ends with the view, so you only need this to start, or after clearing your context. Costs no game time.',
      inputs: {},
      run: () => playing().look(),
    },
    {
      name: 'screenshot',
      picture: true,
      description: 'The view as a picture. Good for telling what something is, or making sense of an odd room. Costs no game time.',
      inputs: { size: { type: 'string', choices: SCREENSHOT_SIZES, description: '"original", 320 by 200, if you leave it out; "small" is half as big each way: fewer tokens, less detail.' } },
      run: ({ size }) => ({ text: 'what you see now', picture: seated().screenshot(size === 'small' ? 'small' : 'original') }),
    },
    {
      name: 'map',
      picture: true,
      description: 'A picture of the level from above, showing only the walls you have seen so far in this attempt. Good when you are lost, or looking for a way you haven\'t tried. Costs no game time.',
      inputs: {},
      run: () => {
        const { picture, across } = seated().mapPicture();
        return { text: `north is up, and the white arrow is you: the picture is ${across} units across. Red lines are walls, brown ones are where the floor changes height, and yellow ones where the ceiling does.`, picture };
      },
    },
    {
      name: 'history',
      description: 'With no inputs: a short summary of everything so far, enough to carry on from after clearing your context. With an attempt: that attempt in detail, a page at a time. Costs no game time.',
      inputs: {
        attempt: { type: 'integer', description: 'Which attempt to go through in detail; 1 is the first.' },
        page: { type: 'integer', description: 'Which page of it; 1 if you leave it out.' },
      },
      run: ({ attempt, page }) => {
        const { journal } = seated();
        if (attempt !== undefined) return attemptPage(journal.events, Number(attempt), page === undefined ? 1 : Number(page));
        if (page !== undefined) throw new Error('"page" needs an "attempt" to go with it');
        turns = 0;
        return catchUp(journal.events);
      },
    },
  ];
  const counted = (tool: Tool): Tool => ({
    ...tool,
    run: (inputs) => {
      host.called();
      return tool.run(inputs);
    },
  });
  return tools.map(counted);
}

/** A tool's inputs as JSON Schema, which is how MCP and web pages describe them. */
export function inputSchema({ inputs }: Tool): { type: 'object'; properties: Record<string, { type: string; description: string; enum?: readonly string[] }>; required: string[]; additionalProperties: false } {
  return {
    type: 'object',
    properties: Object.fromEntries(Object.entries(inputs).map(([name, { type, description, choices }]) => [name, { type, description, ...(choices && { enum: choices }) }])),
    required: Object.keys(inputs).filter((name) => inputs[name]!.required),
    additionalProperties: false,
  };
}

/** `value` as the tool's inputs. Throws, saying what's wrong with them, if they aren't. An agent's could be anything. */
function checkInputs({ name: tool, inputs }: Tool, value: unknown): Record<string, string | number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('the inputs must be an object');
  const checked: Record<string, string | number> = {};
  for (const [name, given] of Object.entries(value)) {
    if (!Object.hasOwn(inputs, name)) throw new Error(`${tool} has no input called "${name}"; it takes ${Object.keys(inputs).join(', ') || 'none'}`);
    const { type, choices } = inputs[name]!;
    if (type === 'string' ? typeof given !== 'string' : !Number.isInteger(given)) throw new Error(`"${name}" must be ${type === 'string' ? 'text' : 'a whole number'}, not ${JSON.stringify(given)}`);
    if (choices && !choices.some((choice) => choice === given)) throw new Error(`"${name}" must be ${choices.join(' or ')}, not ${JSON.stringify(given)}`);
    checked[name] = given as string | number; // checked just above
  }
  const missing = Object.keys(inputs).find((name) => inputs[name]!.required && !Object.hasOwn(checked, name));
  if (missing) throw new Error(`${tool} needs "${missing}": ${inputs[missing]!.description}`);
  return checked;
}

/** Calls a tool by name. Never throws: a mistake is an answer too, one the agent can learn from. */
export async function callTool(tools: readonly Tool[], name: string, input: unknown): Promise<Answer> {
  try {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`there's no tool called "${name}"; use ${tools.map((t) => t.name).join(', ')}`);
    const said = await tool.run(checkInputs(tool, input));
    return { ...(typeof said === 'string' ? { text: said } : said), isError: false };
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    return { text: text.length > ERROR_CHARS ? `${text.slice(0, ERROR_CHARS - 3)}...` : text, isError: true };
  }
}
