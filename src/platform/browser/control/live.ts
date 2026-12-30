// The page's copy of the agent's game. The server sends each turn's inputs in
// one go; this plays them on a game of its own, a tic at a time, and checks
// that it ends up in the same state. The original's network games do the same
// (`TryRunTics`, d_net.c), down to the check: `consistancy`.
//
// A replay is the same thing from a recording: `G_DoPlayDemo` (g_game.c).
import type { TicCmd } from '../../../core/game';
import type { HeadlessGame, Snapshot } from '../../../agent/HeadlessGame';
import { type AgentName, NOBODY } from '../../../agent/agentName';
import type { HostMessage } from '../../../agent/host';
import { type Recording, recordedCmds } from '../../../agent/recording';
import type { Attempt, RunState } from '../../../agent/run';
import type { Results } from '../../../agent/score';
import { Captions } from './captions';

/** What we need of a game. */
export type CopyGame = Pick<HeadlessGame, 'tick' | 'hash'>;
type Turn = Extract<HostMessage, { type: 'turn' }>;
/** What happens in the game. Who's playing isn't: the page deals with that. */
type GameMessage = Exclude<HostMessage, { type: 'agent' }>;

/** Three seconds behind is fine: that's the agent's last turn, and it's thinking. */
const COMFORTABLE = 105;

/** How many times normal speed to play at, `backlog` tics behind. */
export const tempo = (backlog: number): number => 1 + Math.floor(backlog / COMFORTABLE);

export class LiveView<G extends CopyGame> {
  game: G | null = null;
  /** As far as we've played, which may be behind the agent: we don't give away the ending. */
  attempts: readonly Attempt[] = [];
  /** The last turn we've finished showing, in this attempt. */
  turn: Turn | null = null;
  /** What the run came to, once we've shown it finishing the level. */
  results: Results | null = null;
  /** Whose results they are. */
  player: AgentName = NOBODY;
  /** What's wrong, or null. */
  problem: string | null = null;
  /** Tics still to play. */
  backlog = 0;
  /** Tics played of this attempt. */
  tic = 0;
  /** What the agent is saying. Whoever has the clock ticks it. */
  readonly captions = new Captions();
  /** Inputs, a tic each, and what happens between them. */
  private queue: (TicCmd | GameMessage)[] = [];

  /** `begin` returns a game at the end of `start`'s inputs. */
  constructor(private readonly begin: (start: Snapshot) => G) {}

  get state(): 'choosing' | RunState {
    return this.attempts.at(-1)?.state ?? 'choosing';
  }

  receive(message: HostMessage): void {
    if (message.type === 'agent') return;
    if (message.type === 'turn') {
      this.queue.push(...message.cmds);
      this.backlog += message.cmds.length;
    }
    this.queue.push(message); // a turn's own message comes after its inputs: it says how it ended
    this.settle();
  }

  /** Shows a recorded attempt from its start, in place of anything else. */
  replay(recording: Recording): void {
    this.reset();
    const { start, attempt: number, state, hash } = recording;
    const cmds = recordedCmds(recording);
    const comments = [...recording.comments];
    this.queue.push({ type: 'attempt', start: { ...start, cmds: [], hash: 0 }, attempts: [{ number, tics: 0, state: 'playing' }] });
    for (let tic = 0; tic <= cmds.length; tic++) {
      while (comments[0] && comments[0].tic <= tic) this.queue.push({ type: 'comment', ...comments.shift()! });
      if (tic < cmds.length) this.queue.push(cmds[tic]!);
    }
    this.queue.push({ type: 'end', attempts: [{ number, tics: cmds.length, state }], hash });
    this.backlog = cmds.length;
    this.settle();
  }

  /** Plays one tic, if there's one to play. */
  tick(): void {
    const cmd = this.queue[0];
    if (!cmd || 'type' in cmd) return;
    this.queue.shift();
    this.backlog--;
    this.game?.tick(cmd);
    this.tic++;
    this.settle();
  }

  /** Forgets everything. */
  reset(): void {
    this.queue = [];
    this.captions.clear();
    Object.assign(this, { game: null, attempts: [], turn: null, results: null, player: NOBODY, problem: null, backlog: 0, tic: 0 });
  }

  /** Deals with whatever comes before the next tic. */
  private settle(): void {
    for (let next = this.queue[0]; next; next = this.queue[0]) {
      if ('type' in next) this.apply(next);
      else if (this.game) return;
      else this.backlog--; // nothing to play it on
      this.queue.shift();
    }
  }

  private apply(message: GameMessage): void {
    if (message.type === 'comment') return this.captions.add(message.text);
    this.attempts = message.attempts;
    this.results = message.type === 'end' ? null : (message.results ?? null);
    this.player = (message.type !== 'end' && message.player) || NOBODY;
    if (message.type !== 'attempt') {
      if (message.type === 'turn') this.turn = message;
      if (this.game && this.game.hash() !== message.hash) this.problem = 'this page’s game came out different from the agent’s: reload the page';
      return;
    }
    this.turn = null;
    this.problem = null;
    this.captions.clear();
    this.tic = message.start.cmds.length;
    try {
      this.game = this.begin(message.start);
    } catch (err) {
      this.game = null;
      this.problem = err instanceof Error ? err.message : String(err);
    }
  }
}
