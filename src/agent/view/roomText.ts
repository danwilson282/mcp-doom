// The room, as text. Thirty rays that mostly say the same thing: put side by
// side, the ones with one story become one line, "left 44 to left 12: wall
// 120-160". Where the story changes is where the room does: a corner, a
// door, a way out.
import { ROOM_CHARS, SAME_WALL } from '../config/limits';
import { approx, direction } from './format';
import type { End, Ray, Room } from './room';

/** The least and the most. */
type Range = readonly [low: number, high: number];

/** Something on a ray's way that matters: a drop, or another kind of floor. */
interface Stage {
  /** Too far down to climb back. */
  readonly drop: boolean;
  /** How far down a drop is, or null if no ray can see. */
  readonly depth: Range | null;
  readonly at: Range;
  readonly floor: string | null | undefined;
}

/** Steps small enough to walk up and down: how far they go in all, each way. */
interface Steps {
  readonly up: Range | null;
  readonly down: Range | null;
  /** There's one down that they can't see the bottom of. */
  readonly unseen: boolean;
}

/** One ray's story: what matters on the way, what doesn't, and where it stops. */
interface Story {
  readonly stages: readonly Stage[];
  readonly steps: Steps;
  readonly end: End;
}

/** Rays with the same story: from the bearing `left` round to `right`. */
interface Span extends Story {
  readonly left: number;
  readonly right: number;
  readonly at: Range;
  readonly height: Range | null;
}

/** How much of the way to tell: everything; only the drops; or nothing but where it stops. */
const DETAILS = ['all', 'drops', 'ends'] as const;
type Detail = (typeof DETAILS)[number];

const both = ([a, b]: Range, [c, d]: Range): Range => [Math.min(a, c), Math.max(b, d)];
const known = (a: Range | null, b: Range | null): Range | null => (a && b ? both(a, b) : (a ?? b));
const range = ([low, high]: Range, to: (n: number) => number = approx): string => (to(low) === to(high) ? `${to(low)}` : `${to(low)}-${to(high)}`);
/** A range of one, or null for none. */
const one = (n: number | null): Range | null => (n ? [n, n] : null);

function storyOf({ passed, end }: Ray, detail: Detail): Story {
  const stages: Stage[] = [];
  let up = 0;
  let down = 0;
  let unseen = false;
  for (const { at, up: rise, drop, floor } of passed) {
    if (drop ? detail !== 'ends' : detail === 'all' && floor !== undefined) {
      stages.push({ drop, depth: drop && rise !== null ? [-rise, -rise] : null, at: [at, at], floor: detail === 'all' ? floor : undefined });
    }
    if (drop || detail !== 'all') continue;
    if (rise === null) unseen = true;
    else if (rise > 0) up += rise;
    else down -= rise;
  }
  return { stages, steps: { up: one(up), down: one(down), unseen }, end };
}

/** Whether the ray next to a span carries on the same story. `last` is the span's nearest ray. Steps never tell two apart: they don't stop anyone. */
function continues(span: Span, last: End, { stages, end }: Story): boolean {
  if (end.kind !== last.kind || stages.length !== span.stages.length) return false;
  if (!stages.every(({ drop, floor }, i) => drop === span.stages[i]!.drop && floor === span.stages[i]!.floor)) return false;
  if (end.line !== -1 && end.line === last.line) return true;
  return Math.max(end.at, last.at) <= SAME_WALL * Math.min(end.at, last.at);
}

function spansOf(rays: readonly Ray[], detail: Detail): Span[] {
  const spans: Span[] = [];
  let last: End | null = null;
  for (const ray of rays) {
    const { bearing, end } = ray;
    const story = storyOf(ray, detail);
    const { stages, steps } = story;
    const at: Range = [end.at, end.at];
    const height = one(end.height);
    const span = spans.at(-1);
    if (span && last && continues(span, last, story)) {
      spans[spans.length - 1] = {
        ...span,
        right: bearing,
        stages: span.stages.map((stage, i) => ({ ...stage, depth: known(stage.depth, stages[i]!.depth), at: both(stage.at, stages[i]!.at) })),
        steps: { up: known(span.steps.up, steps.up), down: known(span.steps.down, steps.down), unseen: span.steps.unseen || steps.unseen },
        at: both(span.at, at),
        height: known(span.height, height),
      };
    } else spans.push({ ...story, left: bearing, right: bearing, at, height });
    last = end;
  }
  return spans;
}

const FLOOR = 'plain floor';

function stageText({ drop, depth, at, floor }: Stage): string {
  const where = range(at);
  if (!drop) return `${floor ?? FLOOR} at ${where}`;
  const onto = floor === undefined ? '' : ` to ${floor ?? FLOOR}`;
  return depth ? `drop ${range(depth, Math.round)} at ${where}${onto}` : `drop at ${where}, bottom out of sight`;
}

/** The steps, in a list of one or none. */
function stepsText({ up, down, unseen }: Steps): string[] {
  if (up && (down || unseen)) return ['steps'];
  if (up) return [`steps up ${range(up, Math.round)}`];
  if (down) return [`steps down ${range(down, Math.round)}`];
  return unseen ? ['steps down'] : [];
}

function endText({ end, at, height }: Span): string {
  const where = range(at);
  switch (end.kind) {
    case 'ledge':
      return height ? `ledge ${range(height, Math.round)} up at ${where}` : `far side at ${where}`;
    case 'low':
      return `gap ${range(height!, Math.round)} high at ${where}, too low`;
    case 'bars':
      return `see-through barrier ${where}`;
    case 'dark':
      return `too dark past ${where}`;
    case 'hidden':
      return `hidden past ${where}`;
    case 'far':
      return 'clear past 2000';
    default:
      return `${end.kind} ${where}`;
  }
}

/** "left 44-29" on one side, "left 3 to right 9" across the middle. */
function stretch(left: number, right: number): string {
  const [from, to] = [direction(left), direction(right)];
  if (from === to) return from;
  const [side, degrees] = to.split(' ');
  return degrees && from.startsWith(`${side} `) ? `${from}-${degrees}` : `${from} to ${to}`;
}

function spanText(span: Span): string {
  const { left, right, stages, steps } = span;
  return `${stretch(left, right)}: ${[...stepsText(steps), ...stages.map(stageText), endText(span)].join(', ')}`;
}

/**
 * What an agent is told about the room: where they stand, then a line for
 * each stretch of it, left to right. At most `ROOM_CHARS` in all: a room
 * that needs more is told in less detail, so that no side of it is lost.
 */
export function roomText({ floor, ceiling, rays }: Room): string {
  const above = ceiling === null ? 'open sky' : `ceiling ${ceiling} up`;
  const stand = floor === null ? above : `standing ${floor.endsWith('liquid') ? 'in' : 'on'} ${floor}, ${above}`;
  let text = '';
  for (const detail of DETAILS) {
    text = [stand, ...spansOf(rays, detail).map(spanText)].join('\n');
    if (text.length <= ROOM_CHARS) return text;
  }
  return `${text.slice(0, text.lastIndexOf('\n', ROOM_CHARS - 4))}\n...`;
}
