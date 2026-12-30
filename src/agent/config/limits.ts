// How much an agent can do in one turn. Tunable: change the numbers freely.
import { ANGLETURN } from '../../core/game';

/** The most tics a turn lasts with no monster in view when it starts: two seconds. */
export const MAX_TICS = 70;
/** The most with one in view: half a second. */
export const MAX_TICS_IN_DANGER = 17;
/** The fastest a slip can turn, a tic: as fast as the turn keys do while running, about 7 degrees. (A mouse can go faster.) */
export const MAX_TURN = ANGLETURN[1];
/**
 * The darkest a thing can be drawn and still count as seen: a colormap, from
 * 0, full bright, to 31, black. Measured on Freedoom's maps: from about
 * here on, a thing's pixels differ from what's behind them by less than 10
 * in 255.
 */
export const DARKEST = 26;
/** The smallest a thing can be and still count as seen: pixels high, on the original's 320 by 200 screen. */
export const SMALLEST = 4;
/** The most characters the things in view may take: about 150 tokens. */
export const THINGS_CHARS = 600;
/** How many of the things that look alike get a place each. The rest are only counted. */
export const PLACES = { missile: 4, monster: 6, item: 2, other: 2, corpse: 1 } as const;
/** How many rays are cast across the view, one of them straight ahead, and how many degrees apart: 44 either side. */
export const RAYS = 31;
export const RAY_GAP = 88 / (RAYS - 1);
/** How far a ray goes, in map units: as far as a bullet. */
export const RAY_RANGE = 2048;
/** Two rays side by side are one wall if neither is more than this many times as far as the other. */
export const SAME_WALL = 1.5;
/** The most characters the room may take: about 250 tokens. */
export const ROOM_CHARS = 1000;
/** The most characters of the message on screen. The game's own are shorter. */
export const MESSAGE_CHARS = 100;
/** The most the whole view may take, about 500 tokens: status, message, things and room, each within its own limit. */
export const VIEW_CHARS = 2000;
/** The longest a comment, or something learned, can be. The rest is cut. */
export const NOTE_CHARS = 140;
/** The most a "catch me up" may take: about 600 tokens. */
export const CATCH_UP_CHARS = 2500;
/** The most of that for lessons learned. */
export const LEARNED_CHARS = 700;
/** The most a page of one attempt's history may take: about 400 tokens. */
export const PAGE_CHARS = 1500;
/** In a catch-up, for each attempt: how many places, different causes of damage, different messages, and comments. */
export const RECALL = { places: 10, hurts: 6, messages: 6, said: 2 } as const;
/** How far apart, in map units, two places have to be to be worth telling apart. */
export const PLACE_GAP = 200;

/** How many turns before a reply suggests clearing the context. `tools/agent-cost.ts` shows what each choice saves: 10 is a little cheaper, but makes the agent start afresh in the middle of things more often. */
export const CLEAR_TURNS = 25;
/** The most a reply may take besides the view: about 170 tokens. */
export const REPLY_CHARS = 600;
/** The most an error may take. It may quote what the agent sent, which could be any length. */
export const ERROR_CHARS = 700;
/** How many attempts `status` lists, the latest ones. */
export const STATUS_ATTEMPTS = 5;

/** How long `status` waits for the user before it says they haven't decided. Programs that call tools often give up after 60. */
export const WAIT_SECONDS = 45;

/** How long a comment stays on the picture, in tics: three seconds. */
export const CAPTION_TICS = 105;
/** The least it stays if another is waiting for its box: two. */
export const CAPTION_SHORTEST = 70;
/** The most a comment may come after its moment: one. If there's no box for it by then, it's left out. */
export const CAPTION_LATEST = 35;
/** How long a replay, and so a video, opens on the title picture: two seconds. */
export const TITLE_TICS = 70;
/** How long it closes on the project's name and addresses: three. */
export const CREDITS_TICS = 105;
/** How long it shows the results of a finished level: five. */
export const RESULTS_TICS = 175;
