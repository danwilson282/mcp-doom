// The control room page: the user's side of a run. It picks the level, shows
// the agent's game as it's played, and decides on another attempt. The web
// server behind it is src/platform/mcp/controlRoom.ts.
//
// The picture is this page's own: LiveView (live.ts) plays the agent's
// inputs on a game that runs right here. A replay is a second one, beside it:
// the agent may still be playing.
import { HeadlessGame, type Snapshot } from '../../../agent/HeadlessGame';
import { checkWad, parseRecording, type Recording, wadHash } from '../../../agent/recording';
import type { Attempt } from '../../../agent/run';
import type { RecordingInfo } from '../../../agent/runStore';
import type { Stopped } from '../../../agent/turn';
import { TICRATE } from '../../../core/game';
import { SCREENHEIGHT, SCREENWIDTH } from '../../../core/render/Framebuffer';
import { type Font, loadFont } from '../../../core/ui/font';
import { Wad } from '../../../core/wad';
import type { RoomMessage } from '../../mcp/controlRoom';
import { blit, buildPaletteLut } from '../blit';
import { TicClock } from '../loop';
import { fitCanvas } from '../scale';
import { drawCaption } from './captions';
import { LiveView, tempo } from './live';

/** For the end-to-end tests. */
export interface ControlHook {
  /** Tics shown of this attempt. */
  tics(): number;
  backlog(): number;
  /** Of the game that's showing: the agent's, or a replay. */
  hash(): number;
  screenHash(): number;
  problem(): string | null;
  shownTics(): number;
  /** What the agent is saying, or null. */
  caption(): string | null;
  /** Stops the clock: only `runTics` moves the page from then on. */
  pause(): void;
  runTics(n: number): void;
}
declare global {
  interface Window {
    __control?: ControlHook;
  }
}

function find<T extends HTMLElement>(id: string, type: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`the page has no ${id}`);
  return element;
}
const stage = find('stage', HTMLElement);
const canvas = find('screen', HTMLCanvasElement);
const now = find('now', HTMLElement);
const level = find('level', HTMLElement);
const problem = find('problem', HTMLElement);
const turn = find('turn', HTMLElement);
const attempts = find('attempts', HTMLElement);
const history = find('history', HTMLElement);
const restart = find('restart', HTMLButtonElement);
const start = find('start', HTMLFormElement);
const map = find('map', HTMLSelectElement);
const skill = find('skill', HTMLSelectElement);
const watch = find('watch', HTMLFormElement);
const recording = find('recording', HTMLSelectElement);
const watching = find('watching', HTMLElement);
const replayText = find('replay', HTMLElement);
const back = find('back', HTMLButtonElement);

canvas.width = SCREENWIDTH;
canvas.height = SCREENHEIGHT;
const ctx = canvas.getContext('2d')!;
const image = ctx.createImageData(SCREENWIDTH, SCREENHEIGHT);
const words = new Uint32Array(image.data.buffer);

let connected = false;
/** Why the server turned down the last decision, or null. */
let refused: string | null = null;
/** What the game was started with, for the panel. */
let playing: Pick<Snapshot, 'map' | 'skill'> | null = null;

const response = await fetch('/wad');
if (!response.ok) throw new Error(`couldn't load the WAD: ${await response.text()}`);
const wad = await response.arrayBuffer();
/** One game for every attempt: loading the WAD's pictures is slow, and going back to a start isn't. */
let game: HeadlessGame | null = null;
const live = new LiveView((from) => {
  playing = from;
  game ??= new HeadlessGame({ wad, map: from.map, skill: from.skill, loadout: from.loadout });
  game.restore(from);
  return game;
});

const hash = wadHash(wad);
/** Without one there are no captions: a WAD can leave it out. */
let font: Font | null = null;
try {
  font = loadFont(Wad.fromBuffer(wad));
} catch (err) {
  console.warn(`no captions: ${String(err)}`);
}

/** The attempt being played back, or null when we're with the agent. */
let replay: { readonly view: LiveView<HeadlessGame>; readonly recording: Recording } | null = null;
const showing = (): LiveView<HeadlessGame> => replay?.view ?? live;

const STOPPED: Readonly<Record<Stopped, string>> = {
  done: 'did all of it',
  limit: 'stopped: long enough, with a monster in view',
  hurt: 'stopped: it was hurt',
  monster: 'stopped: a monster came into view',
  died: 'it died',
  completed: 'it reached the exit',
};
const seconds = (tics: number): string => `${(tics / TICRATE).toFixed(1)} s`;
const attemptLine = ({ number, tics, state }: Attempt): string => `${number}: ${state}, ${seconds(tics)}`;

const title = (name: string, level: number, attempt: number): string => `${name}, difficulty ${level + 1}, attempt ${attempt}`;

function nowText(): string {
  if (!connected) return 'Agent disconnected';
  if (live.state === 'choosing') return 'The agent is waiting for you';
  if (live.backlog > 0) return 'The agent is moving';
  return { playing: 'The agent is thinking', died: 'The agent died', completed: 'The agent finished the level' }[live.state];
}

/** The panel. Setting text to what it already is does nothing, so this can run every frame. */
function drawPanel(): void {
  const set = (element: HTMLElement, text: string): void => {
    if (element.textContent !== text) element.textContent = text;
  };
  const { state } = live;
  const over = state !== 'playing' && live.backlog === 0;
  set(now, nowText());
  set(level, playing && state !== 'choosing' ? `${playing.map}, difficulty ${playing.skill + 1} of 5` : '');
  set(problem, showing().problem ?? refused ?? '');
  set(turn, live.turn ? `${live.turn.slip}\n${STOPPED[live.turn.result.stopped]}, ${live.turn.result.tics} of ${live.turn.result.asked} tics` : 'none yet');
  set(attempts, live.attempts.map(attemptLine).join('\n'));
  history.hidden = state === 'choosing';
  restart.hidden = !connected || !over || state !== 'died';
  start.hidden = !connected || !over;
  watch.hidden = recording.options.length === 0;
  watching.hidden = !replay;
  if (replay) set(replayText, `${title(replay.recording.start.map, replay.recording.start.skill, replay.recording.attempt)}\n${seconds(replay.view.tic)}${replay.view.backlog ? '' : `, the end: ${replay.view.state}`}`);
}

function drawGame(): void {
  const view = showing();
  canvas.classList.toggle('empty', !view.game);
  if (!view.game) return;
  const { framebuffer, palette } = view.game.screen();
  if (font && view.captions.shown) drawCaption(framebuffer, font, view.captions.shown); // drawn over by the next look
  blit(framebuffer, buildPaletteLut(palette), words);
  ctx.putImageData(image, 0, 0);
}

function fit(): void {
  const { cssWidth, cssHeight } = fitCanvas(stage.clientWidth, stage.clientHeight, devicePixelRatio);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
}
addEventListener('resize', fit);
fit();

/** Fills the list of replays, keeping what's chosen. */
async function listRecordings(): Promise<void> {
  try {
    const answer = await fetch('/recordings');
    if (!answer.ok) return;
    const chosen = recording.value;
    const infos = (await answer.json()) as RecordingInfo[]; // from our own server
    recording.replaceChildren(
      ...infos.map(({ run, attempt, map: name, state, tics }) => new Option(`${name} #${attempt}: ${state === 'playing' ? 'unfinished' : state}, ${seconds(tics)}`, `run=${run}&attempt=${attempt}`)),
    );
    if (infos.some(({ run, attempt }) => chosen === `run=${run}&attempt=${attempt}`)) recording.value = chosen;
  } catch {
    // The server has gone: the page says so already.
  }
}

async function watchRecording(which: string): Promise<void> {
  refused = null;
  try {
    const answer = await fetch(`/recording?${which}`);
    if (!answer.ok) throw new Error(await answer.text());
    const chosen = parseRecording(await answer.json());
    checkWad(chosen, hash);
    const view = new LiveView(({ map: name, skill: level, nomonsters, loadout }) => new HeadlessGame({ wad, map: name, skill: level, nomonsters, loadout }));
    view.replay(chosen);
    replay = { view, recording: chosen };
  } catch (err) {
    refused = err instanceof Error ? err.message : String(err);
  }
}
watch.addEventListener('submit', (event) => {
  event.preventDefault();
  void watchRecording(recording.value);
});
back.addEventListener('click', () => {
  replay = null;
});

const events = new EventSource('/events'); // reconnects by itself
events.onmessage = ({ data }: MessageEvent<string>) => {
  const message = JSON.parse(data) as RoomMessage; // from our own server
  if (message.type === 'hello') {
    // A new connection, and perhaps a new server: it tells us everything again.
    connected = true;
    live.reset();
    map.replaceChildren(...message.maps.map((name) => new Option(name)));
    void listRecordings();
    return;
  }
  live.receive(message);
};
events.onerror = () => {
  connected = false;
};

async function decide(path: string, body: unknown): Promise<void> {
  refused = null;
  try {
    const answer = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!answer.ok) refused = await answer.text();
  } catch {
    refused = 'the server didn’t answer';
  }
}
start.addEventListener('submit', (event) => {
  event.preventDefault();
  void decide('/start', { map: map.value, skill: Number(skill.value) - 1 });
});
restart.addEventListener('click', () => void decide('/restart', {}));

/** One tic of the page's time. The agent's game goes on under a replay, faster if it's behind. */
function runTic(): void {
  const over = live.state;
  live.captions.tick();
  for (let i = tempo(live.backlog); i > 0 && live.backlog > 0; i--) live.tick();
  if (live.state !== over) void listRecordings(); // another attempt has begun, or ended
  replay?.view.captions.tick();
  replay?.view.tick();
}
function draw(): void {
  drawGame();
  drawPanel();
}

const clock = new TicClock();
let paused = false;
function frame(time: number): void {
  requestAnimationFrame(frame);
  if (paused) return drawPanel();
  for (let due = clock.ticsDue(time); due > 0; due--) runTic();
  draw();
}
requestAnimationFrame(frame);

window.__control = {
  tics: () => live.attempts.at(-1)?.tics ?? 0,
  backlog: () => live.backlog,
  hash: () => showing().game?.hash() ?? 0,
  screenHash: () => showing().game?.screenHash() ?? 0,
  problem: () => showing().problem,
  shownTics: () => showing().tic,
  caption: () => showing().captions.shown,
  pause: () => {
    paused = true;
  },
  runTics: (n) => {
    for (let i = 0; i < n; i++) runTic();
    draw();
  },
};
