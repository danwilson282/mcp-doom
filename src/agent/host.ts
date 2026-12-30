// The host: seats the agent at a game, and knows whose move it is. The user
// picks the level, can abandon an attempt, and decides on another; the agent plays the turns
// in between. Neither can do the other's part: the agent's tools (tools.ts)
// never call `start`, `restart` or `abandon`, and the user's page never calls `play`.
//
// Anyone may watch. They're sent inputs, not pictures: enough to play the
// same game themselves. The original's network games worked the same way
// (d_net.c): each machine sent its ticcmds, and all of them ran the lot.
import { type Skill, stateHash, type TicCmd } from '../core/game';
import { type AgentName, agentName, NOBODY } from './agentName';
import type { Snapshot } from './HeadlessGame';
import type { Journal, Notes } from './journal';
import type { MapPicture, Picture, ScreenshotSize } from './pictures';
import type { Attempt, Run, RunState } from './run';
import { slipToCmds } from './slip';
import { type Results, resultsOf } from './score';
import type { TurnResult } from './turn';
import type { Detail } from './view/view';

/** A game set out for an agent to play. */
export interface Table {
  readonly run: Run;
  /** The run's: turns are played through it. */
  readonly journal: Journal;
  /** What the player sees now, as text (`viewText`). */
  readonly look: (detail?: Detail) => string;
  /** The same as a picture. */
  readonly screenshot: (size: ScreenshotSize) => Picture;
  /** Where they've been. */
  readonly mapPicture: () => MapPicture;
  /** The attempt's start, and every input since (`HeadlessGame#snapshot`). */
  readonly snapshot: () => Snapshot;
  readonly map: string;
  readonly skill: Skill;
  /** Called after each turn, note and restart, to keep the run safe. The results are null until the level's finished. */
  readonly save: (results: Results | null, agent: AgentName) => Promise<void>;
}

/** What a watcher is told. Plain JSON. Never for the agent: it holds inputs (requirement P6). */
export type HostMessage =
  /** Who's playing, when that's news. */
  | { readonly type: 'agent'; readonly agent: AgentName }
  /** An attempt, from its start to where it stands: a new one, or the one going on when you began to watch. `player` comes with `results`: who finished the level, which needn't be who's connected now. */
  | { readonly type: 'attempt'; readonly start: Snapshot; readonly attempts: readonly Attempt[]; readonly results?: Results; readonly player?: AgentName }
  /** A turn: the inputs that ran, and the sim's hash after them. `attempts` is how things stood then. `results` (with `player`) is only there if it finished the level. */
  | { readonly type: 'turn'; readonly slip: string; readonly result: TurnResult; readonly cmds: readonly TicCmd[]; readonly hash: number; readonly attempts: readonly Attempt[]; readonly results?: Results; readonly player?: AgentName }
  /** The user abandoned the attempt. `hash` is the sim's, as in a turn. */
  | { readonly type: 'end'; readonly attempts: readonly Attempt[]; readonly hash: number }
  /** Something the agent said, and when: tics into the attempt. One that goes with a turn comes before it. */
  | { readonly type: 'comment'; readonly tic: number; readonly text: string };

export interface HostOptions {
  /** Sets out a new game. Rejects if there's no such map. */
  readonly open: (map: string, skill: Skill) => Promise<Table>;
  /** Where the user decides, to tell the agent: "in the control room, at http://...". */
  readonly where?: () => string;
  /** Holds an agent's question open until `decided` resolves, or not for so long that it gives up on us. This folder has no clock, so whoever has one says. By default it's not held at all. */
  readonly hold?: (decided: Promise<void>) => Promise<void>;
}

export class Host {
  /** The game being played, or the last one. Null until the user picks a level. */
  table: Table | null = null;
  readonly where: () => string;
  /** What the run came to, once the level's finished; null until then. */
  results: Results | null = null;
  /** Who the agent says it is, and who the user says it is. For as long as the same program is connected. */
  private readonly names = { agent: NOBODY, user: NOBODY };
  /** Who played this run: `agent`, until an attempt's over. Whoever connects after that had no part in it, unless there's another attempt. */
  private player: AgentName = NOBODY;
  /** Tool calls in this run. */
  private calls = 0;
  private readonly watchers = new Set<(message: HostMessage) => void>();
  private busy = false;

  constructor(private readonly options: HostOptions) {
    this.where = options.where ?? (() => 'where they started the game');
  }

  get state(): 'choosing' | RunState {
    return this.table?.run.state ?? 'choosing';
  }

  /** Whether the attempt is over with the level unfinished, so that the user has to decide what's next. */
  get lost(): boolean {
    return this.state === 'died' || this.state === 'abandoned';
  }

  /** Who's playing. The user knows best. */
  get agent(): AgentName {
    const { agent, user } = this.names;
    return { model: user.model ?? agent.model, effort: user.effort ?? agent.effort };
  }

  /** Someone says who's playing. The agent may leave out what it doesn't know, or has said before. A user's blank means whatever the agent says. */
  async identify(by: 'agent' | 'user', said: Parameters<typeof agentName>[0]): Promise<void> {
    const before = this.agent;
    const name = agentName(said);
    const agents = this.names.agent;
    if (by === 'agent') this.names.agent = { model: name.model ?? agents.model, effort: name.effort ?? agents.effort };
    // The page sends both boxes. One that agrees with the agent isn't a correction.
    else this.names.user = { model: name.model === agents.model ? null : name.model, effort: name.effort === agents.effort ? null : name.effort };
    const { agent } = this;
    if (agent.model === before.model && agent.effort === before.effort) return;
    this.tell({ type: 'agent', agent });
    if (this.state === 'playing') await this.save();
  }

  /** The user's: a new run. Not while one is being played. */
  async start(map: string, skill: Skill): Promise<void> {
    if (this.state === 'playing') throw new Error('the agent is still playing');
    if (this.busy) throw new Error('a game is already being set out');
    this.busy = true; // setting out a game takes a moment, and a button can be clicked twice
    try {
      this.table = await this.options.open(map, skill);
      this.results = null;
      this.calls = 0;
      this.player = this.agent;
    } finally {
      this.busy = false;
    }
    this.tell(this.attempt(this.table));
    if (this.known) await this.save();
  }

  /** The user's: ends the attempt being played. The agent finds out at its next call. */
  async abandon(): Promise<void> {
    const { table } = this;
    if (!table || this.state !== 'playing') throw new Error('no attempt is being played');
    const { run, journal } = table;
    journal.abandon();
    this.tell({ type: 'end', attempts: run.attempts, hash: stateHash(run.game) });
    await this.save();
  }

  /** The user's: another attempt, after a death or an abandoned one. */
  async restart(): Promise<void> {
    const { table } = this;
    if (!table || !this.lost || this.busy) throw new Error('only a death or an abandoned attempt can be restarted');
    table.journal.restart();
    this.tell(this.attempt(table));
    await this.save();
  }

  /** Counts a tool call, for the results. */
  called(): void {
    this.calls++;
  }

  /** The agent's: a turn, and anything it has to say. Throws as `Journal#play` does. */
  async play(slip: string, notes: Notes = {}): Promise<TurnResult> {
    const { table } = this;
    if (!table) throw new Error('there is no game yet');
    const { run, journal } = table;
    const before = journal.events.length;
    const result = journal.play(slip, notes);
    this.tellComments(journal, before);
    this.results = resultsOf(run, this.calls);
    // The slip always comes to the same cmds, and a turn runs them in order until it stops.
    const cmds = slipToCmds(slip).slice(0, result.tics);
    this.tell({ type: 'turn', slip, result, cmds, hash: stateHash(run.game), attempts: run.attempts, ...this.outcome() });
    await this.save();
    return result;
  }

  /** The agent's: something to say or remember, without moving. */
  async note({ say, learned }: Notes): Promise<void> {
    const { table } = this;
    if (!table) throw new Error('there is no game yet');
    const { journal } = table;
    const before = journal.events.length;
    if (say !== undefined) journal.say(say);
    if (learned !== undefined) journal.learn(learned);
    this.tellComments(journal, before);
    await this.save();
  }

  /** Resolves once it's the agent's move, or `hold` gives up. */
  async wait(): Promise<void> {
    const { hold } = this.options;
    if (!hold || (this.state !== 'choosing' && !this.lost)) return;
    let stop = (): void => {};
    const decided = new Promise<void>((resolve) => {
      stop = this.listen(() => resolve());
    });
    await hold(decided);
    stop();
  }

  /** Calls `watcher` with every message from now on, starting with the attempt as it stands. Returns how to stop. */
  watch(watcher: (message: HostMessage) => void): () => void {
    if (this.known) watcher({ type: 'agent', agent: this.agent });
    if (this.table) watcher(this.attempt(this.table));
    return this.listen(watcher);
  }

  /** Keeps the run safe, under the name of whoever played it. */
  private async save(): Promise<void> {
    if (this.state === 'playing') this.player = this.agent;
    await this.table?.save(this.results, this.player);
  }

  private get known(): boolean {
    return this.agent.model !== null || this.agent.effort !== null;
  }

  private listen(watcher: (message: HostMessage) => void): () => void {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  }

  /** Passes on what was said since the journal was `from` events long: the journal's words, which are tidied, not the agent's. */
  private tellComments({ events }: Journal, from: number): void {
    for (const event of events.slice(from)) if (event.kind === 'said') this.tell({ type: 'comment', tic: event.tic, text: event.text });
  }

  private tell(message: HostMessage): void {
    for (const watcher of [...this.watchers]) watcher(message);
  }

  /** The results and whose they are, as a part of a message, if there are any. */
  private outcome(): { results?: Results; player?: AgentName } {
    return this.results ? { results: this.results, player: this.player } : {};
  }

  private attempt({ snapshot, run }: Table): HostMessage {
    return { type: 'attempt', start: snapshot(), attempts: run.attempts, ...this.outcome() };
  }
}
