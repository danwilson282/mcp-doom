// The journal: everything that happens in a run, in order, as a list that's
// only ever added to. The summaries an agent reads are worked out from it
// (history.ts). It's the memory a player has in their head, for a player
// whose head may be emptied at any moment.
//
// It holds what a player would remember, in the words they'd have for it:
// things by their looks, places by how far they are from the start. Not the
// inputs: the game is deterministic, so with those an agent could copy an
// attempt instead of playing one.
import type { Game } from '../core/game';
import { FRACUNIT } from '../core/math';
import type { Mobj } from '../core/sim';
import { NOTE_CHARS } from './config/limits';
import type { Looks } from './config/looks';
import { floorLook } from './config/surfaces';
import type { Run, RunState } from './run';
import { slipToCmds } from './slip';
import { playTurn, type TurnResult } from './turn';
import { inView } from './view/things';

interface When {
  /** 1 for the first. */
  readonly attempt: number;
  /** Tics since that attempt started. */
  readonly tic: number;
}
/** In map units from where the attempt started. West and south are negative. */
interface Where {
  readonly east: number;
  readonly north: number;
}

/** The ways an attempt can be over. */
type Ended = Exclude<RunState, 'playing'>;
const ENDED: readonly unknown[] = ['died', 'completed', 'abandoned'] satisfies Ended[];

type Happening =
  | { readonly kind: 'start' }
  /** Where a turn ended. `facing` is in degrees: 0 is north, 90 east, as on a compass. */
  | ({ readonly kind: 'place'; readonly facing: number } & Where)
  /** `health` is what's left. */
  | ({ readonly kind: 'hurt'; readonly amount: number; readonly health: number; readonly by: string } & Where)
  /** Something the game said on the screen. */
  | { readonly kind: 'message'; readonly text: string }
  /** How many monsters are dead by now. */
  | { readonly kind: 'kill'; readonly total: number }
  | { readonly kind: 'said'; readonly text: string }
  | { readonly kind: 'learned'; readonly text: string }
  /** `by`: what hurt them last, if they died. */
  | ({ readonly kind: 'end'; readonly state: Ended; readonly by: string | null } & Where);

export type JournalEvent = When & Happening;

/** What an agent may add to a turn. */
export interface Notes {
  readonly say?: string;
  readonly learned?: string;
}

const WHERE = { east: 'number', north: 'number' } as const;
/** What each kind of event holds, to check one that comes from a file. */
const FIELDS: Readonly<Record<JournalEvent['kind'], Readonly<Record<string, 'number' | 'string' | 'string or null'>>>> = {
  start: {},
  place: { facing: 'number', ...WHERE },
  hurt: { amount: 'number', health: 'number', by: 'string', ...WHERE },
  message: { text: 'string' },
  kill: { total: 'number' },
  said: { text: 'string' },
  learned: { text: 'string' },
  end: { state: 'string', by: 'string or null', ...WHERE },
};

/** `value` as an event, or null if it isn't one. */
export function parseEvent(value: unknown): JournalEvent | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Readonly<Record<string, unknown>>;
  const { kind } = record;
  if (typeof kind !== 'string' || !Object.hasOwn(FIELDS, kind)) return null;
  const fields = { attempt: 'number', tic: 'number', ...FIELDS[kind as JournalEvent['kind']] };
  const ok = Object.entries(fields).every(([name, type]) => typeof record[name] === type || (type === 'string or null' && (record[name] === null || typeof record[name] === 'string')));
  if (!ok || (kind === 'end' && !ENDED.includes(record['state']))) return null;
  return value as JournalEvent; // checked above, field by field
}

/** The parts of the game that say something has happened, when they change. */
interface Watched {
  readonly health: number;
  readonly message: string | null;
  readonly bonuscount: number;
  readonly killcount: number;
}
function watch({ player, hud }: Game): Watched {
  const { health, bonuscount, killcount } = player!;
  return { health, message: hud.message, bonuscount, killcount };
}

/** On one line, and not too long. */
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, NOTE_CHARS);

export class Journal {
  private readonly log: JournalEvent[] = [];
  /** Where the player's body was when the attempt started, fixed. */
  private origin!: Pick<Mobj, 'x' | 'y'>;
  private hurtBy: string | null = null;

  /** `run` must be at its start: from here on, play and restart it through the journal. `looks` is the WAD's (`HeadlessGame#looks`). */
  constructor(
    private readonly run: Run,
    private readonly looks: Looks,
  ) {
    this.start();
  }

  /** Everything so far, oldest first. */
  get events(): readonly JournalEvent[] {
    return this.log;
  }

  /** Plays a turn (`playTurn`), and notes what happens. Throws as that does, having noted nothing. */
  play(slip: string, { say, learned }: Notes = {}): TurnResult {
    slipToCmds(slip); // throws now if it's no good, before the comment is down
    const { run } = this;
    if (run.state !== 'playing') throw new Error(`the attempt is over: ${run.state}`);
    if (say !== undefined) this.say(say);
    let before = watch(run.game);
    const result = playTurn(run, slip, () => {
      const after = watch(run.game);
      this.compare(before, after);
      before = after;
    });
    const { state } = run;
    if (state === 'playing') this.add({ kind: 'place', facing: this.facing(), ...this.where() });
    else this.add({ kind: 'end', state, by: state === 'died' ? this.hurtBy : null, ...this.where() });
    if (learned !== undefined) this.learn(learned);
    return result;
  }

  /** The agent's commentary. */
  say(text: string): void {
    if (tidy(text)) this.add({ kind: 'said', text: tidy(text) });
  }

  /** Something the agent wants to remember, in this attempt and the ones after. */
  learn(text: string): void {
    if (tidy(text)) this.add({ kind: 'learned', text: tidy(text) });
  }

  /** Ends the attempt where it stands (`Run#abandon`). */
  abandon(): void {
    this.run.abandon();
    this.add({ kind: 'end', state: 'abandoned', by: null, ...this.where() });
  }

  /** The next attempt (`Run#restart`). */
  restart(): void {
    this.run.restart();
    this.start();
  }

  private start(): void {
    const { x, y } = this.run.game.player!.mo;
    this.origin = { x, y };
    this.hurtBy = null;
    this.add({ kind: 'start' });
  }

  private add(event: Happening): void {
    const { number: attempt, tics: tic } = this.run.attempts.at(-1)!;
    this.log.push({ attempt, tic, ...event });
  }

  /** Notes what changed in one tic. */
  private compare(before: Watched, after: Watched): void {
    if (after.killcount > before.killcount) this.add({ kind: 'kill', total: after.killcount });
    // The same words twice in a row are two messages if there was a flash of gold as well: two clips.
    if (after.message !== null && (after.message !== before.message || after.bonuscount > before.bonuscount)) this.add({ kind: 'message', text: after.message });
    if (after.health < before.health) {
      this.hurtBy = this.culprit();
      this.add({ kind: 'hurt', amount: before.health - after.health, health: after.health, by: this.hurtBy, ...this.where() });
    }
  }

  /** What just hurt the player, as far as they could tell: by its looks, if it's in view. */
  private culprit(): string {
    const { game } = this.run;
    const { mo, attacker } = game.player!;
    if (attacker === mo) return 'their own shot';
    if (attacker) return (inView(game, (thing) => thing === attacker).length > 0 && this.looks[attacker.info.name]) || 'something out of sight';
    const floor = floorLook(mo.subsector.sector.floorpic);
    return floor ? `standing ${floor.endsWith('liquid') ? 'in' : 'on'} ${floor}` : 'nothing they could see';
  }

  private where(): Where {
    const { x, y } = this.run.game.player!.mo;
    return { east: Math.round((x - this.origin.x) / FRACUNIT), north: Math.round((y - this.origin.y) / FRACUNIT) };
  }

  /** The game counts angles from east, anticlockwise; a compass from north, clockwise. */
  private facing(): number {
    return Math.round(450 - (this.run.game.player!.mo.angle / 2 ** 32) * 360) % 360;
  }
}
