// What an agent can ask of its journal: "catch me up", short enough to
// start a fresh context with, and one attempt in detail, a page at a time.
// Both are worked out from the list of events each time, and change nothing.
import { CATCH_UP_CHARS, LEARNED_CHARS, PAGE_CHARS, PLACE_GAP, RECALL } from './config/limits';
import type { JournalEvent } from './journal';

type Kind = JournalEvent['kind'];
type Of<K extends Kind> = Extract<JournalEvent, { kind: K }>;
interface Place {
  readonly east: number;
  readonly north: number;
}

/** Nearer the start than this, either way, isn't worth saying. */
const NEAR = 50;
/** The longest a message from the game is quoted. */
const QUOTE = 60;
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

const ofKind = <K extends Kind>(events: readonly JournalEvent[], kind: K): Of<K>[] => events.filter((event): event is Of<K> => event.kind === kind);
const ofAttempt = (events: readonly JournalEvent[], attempt: number): JournalEvent[] => events.filter((event) => event.attempt === attempt);
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "500 east 310 north", from the start; "the start" itself is null. */
function placeText({ east, north }: Place): string | null {
  const part = (n: number, plus: string, minus: string): string[] => (Math.abs(n) < NEAR ? [] : [`${Math.round(Math.abs(n) / 10) * 10} ${n > 0 ? plus : minus}`]);
  return [...part(east, 'east', 'west'), ...part(north, 'north', 'south')].join(' ') || null;
}

/** The places on a way that are at least `gap` apart. */
function thin(places: readonly Place[], gap: number): Place[] {
  const kept: Place[] = [];
  let last: Place = { east: 0, north: 0 };
  for (const place of places) {
    if (Math.hypot(place.east - last.east, place.north - last.north) < gap) continue;
    kept.push(place);
    last = place;
  }
  return kept;
}

/** The way someone went, in at most `RECALL.places`, the last always one of them. */
function wayOf(places: readonly Place[]): Place[] {
  let gap = PLACE_GAP;
  let way = thin(places, gap);
  while (way.length >= RECALL.places) way = thin(places, (gap *= 1.5));
  const end = places.at(-1);
  const last = way.at(-1);
  if (end && last && Math.hypot(end.east - last.east, end.north - last.north) >= PLACE_GAP) way.push(end);
  return way;
}

/** Adds up `amount` for each different `name`, in the order they first came up. */
function tally<T>(items: readonly T[], name: (item: T) => string, amount: (item: T) => number = () => 1): [name: string, total: number][] {
  const totals = new Map<string, number>();
  for (const item of items) totals.set(name(item), (totals.get(name(item)) ?? 0) + amount(item));
  return [...totals];
}

/** What there is to say of one attempt: a line each for where, what hurt, kills, messages and comments. */
function gist(events: readonly JournalEvent[]): string[] {
  const line = (name: string, parts: readonly string[]): string[] => (parts.length ? [`${name}: ${parts.join('; ')}`] : []);
  const hurts = tally(ofKind(events, 'hurt'), ({ by }) => by, ({ amount }) => amount).sort(([, a], [, b]) => b - a);
  const messages = tally(ofKind(events, 'message'), ({ text }) => text.slice(0, QUOTE)).slice(-RECALL.messages);
  const kills = ofKind(events, 'kill').at(-1)?.total;
  return [
    ...line('went', wayOf(ofKind(events, 'place')).map((place) => placeText(place) ?? 'back to the start')),
    ...line('hurt', hurts.slice(0, RECALL.hurts).map(([by, total]) => `${total} by ${by}`)),
    ...line('killed', kills === undefined ? [] : [`${kills}`]),
    ...line('read', messages.map(([text, times]) => (times > 1 ? `${times} x ${text}` : text))),
    ...line('said', ofKind(events, 'said').slice(-RECALL.said).map(({ text }) => `"${text}"`)),
  ];
}

function endingOf({ state, tic, by, ...place }: Of<'end'>): string {
  const where = placeText(place) ?? 'at the start';
  return `${state} after ${plural(tic, 'tic')}, ${where}${by === null ? '' : `, killed by ${by}`}`;
}

/** An attempt under its heading. One still going, with nothing to tell, is left out. */
function section(events: readonly JournalEvent[], attempt: number): string[] {
  const mine = ofAttempt(events, attempt);
  const end = ofKind(mine, 'end')[0];
  const lines = gist(mine);
  if (!end && lines.length === 0) return [];
  return [end ? `ATTEMPT ${attempt}: ${endingOf(end)}` : `ATTEMPT ${attempt} (now)`, ...lines];
}

/** How things stand now. */
function standing(events: readonly JournalEvent[], attempt: number): string {
  const mine = ofAttempt(events, attempt);
  const end = ofKind(mine, 'end')[0];
  if (end) return `attempt ${attempt}, ${{ died: 'died; only the user can restart', abandoned: 'abandoned by the user; only they can restart', completed: 'level completed' }[end.state]}`;
  const last = ofKind(mine, 'place').at(-1);
  const where = last && placeText(last);
  const facing = last ? `, facing ${COMPASS[Math.round(last.facing / 45) % 8]}` : '';
  return `attempt ${attempt}, playing, ${plural(mine.at(-1)!.tic, 'tic')} in; now ${where ? `${where} of the start` : 'at the start'}${facing}`;
}

/** What was learned, in any attempt, the newest first, each thing once. */
function lessons(events: readonly JournalEvent[]): string[] {
  const unique = new Map<string, string>();
  for (const { text } of ofKind(events, 'learned').reverse()) {
    if (!unique.has(text.toLowerCase())) unique.set(text.toLowerCase(), text);
  }
  const all = [...unique.values()].map((text) => `- ${text}`);
  if (all.length === 0) return ['- nothing noted yet'];
  let left = LEARNED_CHARS;
  const fits = all.filter((text) => (left -= text.length + 1) >= 0);
  return fits.length < all.length ? [...fits, `- and ${all.length - fits.length} older`] : all;
}

/**
 * "Catch me up": enough to carry on from with nothing else in mind. How
 * things stand, everything learned, then each attempt, the latest first. At
 * most `CATCH_UP_CHARS`: what doesn't fit is the oldest, and it says so.
 */
export function catchUp(events: readonly JournalEvent[]): string {
  const current = events.at(-1)?.attempt ?? 1;
  let text = [standing(events, current), '', 'LEARNED', ...lessons(events)].join('\n');
  /** Kept for "and 123 earlier attempts". */
  const spare = 28;
  for (let attempt = current; attempt >= 1; attempt--) {
    const lines = section(events, attempt);
    if (lines.length === 0) continue;
    const next = `\n\n${lines.join('\n')}`;
    if (text.length + next.length + spare > CATCH_UP_CHARS) return `${text}\n\nand ${plural(attempt, 'earlier attempt')}`;
    text += next;
  }
  return text;
}

function eventText(event: JournalEvent): string | null {
  switch (event.kind) {
    case 'start':
      return null;
    case 'place':
      return `at ${placeText(event) ?? 'the start'}`;
    case 'hurt':
      return `hurt ${event.amount} by ${event.by}, health ${event.health}`;
    case 'message':
      return `read: ${event.text.slice(0, QUOTE)}`;
    case 'kill':
      return `killed something, ${event.total} in all`;
    case 'said':
      return `said "${event.text}"`;
    case 'learned':
      return `learned: ${event.text}`;
    case 'end':
      return `${event.state}, ${placeText(event) ?? 'at the start'}`;
  }
}

/** Everything that happened in one attempt, by tic, a page at a time; places too near the last one told are left out. Throws, saying what there is, if there's no such attempt or page. */
export function attemptPage(events: readonly JournalEvent[], attempt: number, page = 1): string {
  const mine = ofAttempt(events, attempt);
  const count = events.at(-1)?.attempt ?? 0;
  if (mine.length === 0) throw new RangeError(`there’s no attempt ${attempt}: there’s been ${count}`);

  const far = new Set<unknown>(thin(ofKind(mine, 'place'), PLACE_GAP));
  const lines = mine.flatMap((event) => {
    const text = event.kind === 'place' && !far.has(event) ? null : eventText(event);
    return text === null ? [] : [`${event.tic} ${text}`];
  });
  const pages: string[][] = [[]];
  /** What's left of a page, with room for its heading. */
  let left = PAGE_CHARS - 40;
  for (const line of lines) {
    if (line.length + 1 > left) {
      pages.push([]);
      left = PAGE_CHARS - 40;
    }
    pages.at(-1)!.push(line);
    left -= line.length + 1;
  }
  const chosen = pages[page - 1];
  if (!chosen) throw new RangeError(`attempt ${attempt} has ${plural(pages.length, 'page')}, not ${page}`);
  return [`attempt ${attempt}, page ${page} of ${pages.length}`, ...chosen].join('\n');
}
