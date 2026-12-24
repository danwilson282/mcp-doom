// The page's copy of the agent's game. The server sends each turn's inputs in
// one go; this plays them on a game of its own, a tic at a time, and checks
// that it ends up in the same state. The original's network games do the same
// (`TryRunTics`, d_net.c), down to the check: `consistancy`.
import type { TicCmd } from '../../../core/game';
import type { HeadlessGame, Snapshot } from '../../../agent/HeadlessGame';
import type { HostMessage } from '../../../agent/host';
import type { Attempt, RunState } from '../../../agent/run';

/** What we need of a game. */
export type CopyGame = Pick<HeadlessGame, 'tick' | 'hash'>;
type Turn = Extract<HostMessage, { type: 'turn' }>;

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
  /** What's wrong, or null. */
  problem: string | null = null;
  /** Tics still to play. */
  backlog = 0;
  private queue: (TicCmd | HostMessage)[] = [];

  /** `begin` returns a game at the end of `start`'s inputs. */
  constructor(private readonly begin: (start: Snapshot) => G) {}

  get state(): 'choosing' | RunState {
    return this.attempts.at(-1)?.state ?? 'choosing';
  }

  receive(message: HostMessage): void {
    if (message.type === 'turn') {
      this.queue.push(...message.cmds);
      this.backlog += message.cmds.length;
    }
    this.queue.push(message); // a turn's own message comes after its inputs: it says how it ended
    this.settle();
  }

  /** Plays one tic, if there's one to play. */
  tick(): void {
    const cmd = this.queue[0];
    if (!cmd || 'type' in cmd) return;
    this.queue.shift();
    this.backlog--;
    this.game?.tick(cmd);
    this.settle();
  }

  /** Forgets everything. */
  reset(): void {
    this.queue = [];
    Object.assign(this, { game: null, attempts: [], turn: null, problem: null, backlog: 0 });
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

  private apply(message: HostMessage): void {
    this.attempts = message.attempts;
    if (message.type === 'turn') {
      this.turn = message;
      if (this.game && this.game.hash() !== message.hash) this.problem = 'this page’s game came out different from the agent’s: reload the page';
      return;
    }
    this.turn = null;
    this.problem = null;
    try {
      this.game = this.begin(message.start);
    } catch (err) {
      this.game = null;
      this.problem = err instanceof Error ? err.message : String(err);
    }
  }
}
