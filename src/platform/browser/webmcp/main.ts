// The WebMCP page: the game, its rules and its journal, all in one web page
// with no server behind it. The user picks a WAD file and a level; the
// browser's own agent plays, through the tools in webmcp.ts.
//
// The agent's game runs right here, but a turn is over in a few
// milliseconds. So, as in the control room, the user watches a second one,
// which plays the same inputs at the speed they were meant to be seen
// (control/live.ts).
import { WAIT_SECONDS } from '../../../agent/config/limits';
import { HeadlessGame, type Snapshot } from '../../../agent/HeadlessGame';
import type { Host } from '../../../agent/host';
import { openHost } from '../../../agent/openHost';
import { wadHash } from '../../../agent/recording';
import { listRecordings } from '../../../agent/runStore';
import { SKILLS } from '../../../core/game';
import { SCREENHEIGHT, SCREENWIDTH } from '../../../core/render/Framebuffer';
import { type Font, loadFont } from '../../../core/ui/font';
import { listMaps, Wad } from '../../../core/wad';
import { blit, buildPaletteLut } from '../blit';
import { drawCaptions } from '../control/captions';
import { LiveView, tempo } from '../control/live';
import { scoreText } from '../control/resultsCard';
import { attemptLine, seconds, turnLines } from '../control/words';
import { TicClock } from '../loop';
import { fitCanvas } from '../scale';
import { openDatabase } from './database';
import { fetchHosted, listHosted } from './hostedWads';
import { BrowserRunStore } from './runStore';
import { loadWad, type SavedWad, saveWad } from './savedWad';
import { offerTools } from './webmcp';

declare global {
  interface Window {
    /** For the end-to-end tests. */
    __webmcp?: {
      /** Tics the agent has played of this attempt, as far as we've shown. */
      tics(): number;
      backlog(): number;
      screenHash(): number;
    };
  }
}

/** How many runs back the page lists. */
const RUNS_LISTED = 10;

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
const abandon = find('abandon', HTMLButtonElement);
const restart = find('restart', HTMLButtonElement);
const history = find('history', HTMLElement);
const turn = find('turn', HTMLElement);
const attempts = find('attempts', HTMLElement);
const start = find('start', HTMLFormElement);
const map = find('map', HTMLSelectElement);
const skill = find('skill', HTMLSelectElement);
const pick = find('pick', HTMLElement);
const wadName = find('wad', HTMLElement);
const hosted = find('hosted', HTMLElement);
const own = find('own', HTMLElement);
const file = find('file', HTMLInputElement);
const toolsText = find('tools', HTMLElement);
const earlier = find('earlier', HTMLElement);
const runs = find('runs', HTMLElement);

canvas.width = SCREENWIDTH;
canvas.height = SCREENHEIGHT;
const ctx = canvas.getContext('2d', { alpha: false })!;
const image = ctx.createImageData(SCREENWIDTH, SCREENHEIGHT);
const words = new Uint32Array(image.data.buffer);

const reason = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const database = openDatabase();
const store = new BrowserRunStore(database);

/** Everything that goes with one WAD. */
interface Loaded {
  readonly host: Host;
  readonly live: LiveView<HeadlessGame>;
  /** `wadHash`. */
  readonly hash: number;
  /** Without one there are no captions: a WAD can leave it out. */
  readonly font: Font | null;
  /** Takes its tools back from the browser. */
  readonly close: () => void;
}
let loaded: Loaded | null = null;
let playing: Pick<Snapshot, 'map' | 'skill'> | null = null;
let trouble: string | null = null;
/** A WAD takes a moment to load, and a button can be clicked twice. */
let busy = true;

/** Waits for the user to decide, but not so long that an agent gives up on us. */
const hold = (decided: Promise<void>): Promise<void> => Promise.race([decided, new Promise<void>((resolve) => setTimeout(resolve, WAIT_SECONDS * 1000))]);

function fontOf(lumps: Wad): Font | null {
  try {
    return loadFont(lumps);
  } catch (err) {
    console.warn(`no captions: ${String(err)}`);
    return null;
  }
}

/** Opens a WAD in place of the last one, and offers the browser's agent the tools to play it. */
async function openWad({ name, bytes }: SavedWad): Promise<void> {
  const lumps = Wad.fromBuffer(bytes);
  const maps = listMaps(lumps);
  if (maps.length === 0) throw new Error('it has no maps in it');
  const host = openHost({ wad: bytes, store, hold, where: () => 'on this page', onTrouble: (message) => (trouble = message) });
  let game: HeadlessGame | null = null; // one for every attempt: going back to a start is quicker than loading the WAD
  const live = new LiveView((from) => {
    playing = from;
    game ??= new HeadlessGame({ wad: bytes, map: from.map, skill: from.skill, loadout: from.loadout });
    game.restore(from);
    return game;
  });
  loaded?.close();
  loaded = null;
  let close = (): void => {};
  if (document.modelContext) {
    try {
      close = await offerTools(document.modelContext, host);
      toolsText.textContent = 'The tools are ready. Ask your browser’s agent to play the game on this page.';
    } catch (err) {
      toolsText.textContent = `The browser turned our tools down: ${reason(err)}`;
    }
  }
  host.watch((message) => live.receive(message));
  loaded = { host, live, hash: wadHash(bytes), font: fontOf(lumps), close };
  playing = null;
  wadName.textContent = `Using ${name}.`;
  map.replaceChildren(...maps.map((each) => new Option(each)));
  await listRuns();
}

/** The runs this browser has kept, on this WAD. */
async function listRuns(): Promise<void> {
  if (!loaded) return;
  const infos = await listRecordings(store, loaded.hash, RUNS_LISTED);
  earlier.hidden = infos.length === 0;
  runs.textContent = infos.map(({ map: name, skill: difficulty, attempt, state, tics }) => `${name}, difficulty ${difficulty + 1}, attempt ${attempt}: ${state}, ${seconds(tics)}`).join('\n');
}

/** Does something for the user, one thing at a time, and says so if it can't. */
async function attemptTo(what: () => Promise<void>, failed = ''): Promise<void> {
  if (busy) return;
  busy = true;
  trouble = null;
  try {
    await what();
  } catch (err) {
    trouble = failed + reason(err);
  } finally {
    busy = false;
  }
}

file.addEventListener('change', () => {
  const chosen = file.files?.[0];
  if (!chosen) return;
  void pickWad(chosen.name, async () => ({ name: chosen.name, bytes: await chosen.arrayBuffer() }));
});

/** Opens a WAD the user has picked, and keeps it for next time. */
function pickWad(name: string, read: () => Promise<SavedWad>): Promise<void> {
  return attemptTo(async () => {
    const wad = await read();
    await openWad(wad);
    // It's only a convenience: the browser may be short of room, or in a private window.
    // It takes a moment, and the user can start playing meanwhile.
    void database.then((open) => saveWad(open, wad)).catch((err: unknown) => (trouble = `The WAD wasn’t saved, so you’ll have to pick it again next time: ${reason(err)}`));
  }, `Couldn’t open ${name}: `);
}

/** A button for each WAD the site offers. Most sites have none. */
void listHosted().then((wads) => {
  hosted.replaceChildren(
    ...wads.map(({ name, size }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `Use ${name} (${(size / 1e6).toFixed(1)} MB)`;
      button.addEventListener('click', () => void pickWad(name, () => fetchHosted(name)));
      return button;
    }),
  );
  if (wads.length > 0) own.textContent = 'Or your own WAD file';
});
start.addEventListener('submit', (event) => {
  event.preventDefault();
  void attemptTo(async () => {
    await loaded?.host.start(map.value, SKILLS.find((s) => s === Number(skill.value) - 1)!);
    await listRuns();
  });
});
abandon.addEventListener('click', () => void attemptTo(async () => loaded?.host.abandon()));
restart.addEventListener('click', () => void attemptTo(async () => loaded?.host.restart()));

/** The panel. Setting text to what it already is does nothing, so this can run every frame. */
function drawPanel(): void {
  const set = (element: HTMLElement, text: string): void => {
    if (element.textContent !== text) element.textContent = text;
  };
  const live = loaded?.live;
  const state = live?.state ?? 'choosing';
  const shown = !live || live.backlog === 0;
  const over = state !== 'playing' && shown;
  set(now, busy ? 'Loading' : !loaded ? 'Pick a WAD file' : !shown ? 'The agent is moving' : { choosing: 'Pick a level', playing: 'The agent is thinking', died: 'The agent died', abandoned: 'You abandoned the attempt', completed: 'The agent finished the level' }[state]);
  set(level, playing ? `${playing.map}, difficulty ${playing.skill + 1} of 5` : '');
  set(problem, live?.problem ?? trouble ?? '');
  set(turn, turnLines(live?.turn ?? null));
  set(attempts, live ? [...live.attempts.map(attemptLine), ...(live.results ? [scoreText(live.results.score)] : [])].join('\n') : '');
  history.hidden = state === 'choosing';
  abandon.hidden = busy || state !== 'playing';
  restart.hidden = busy || !over || (state !== 'died' && state !== 'abandoned');
  start.hidden = busy || !loaded || !over; // a click would be ignored
  pick.hidden = busy || !over; // another WAD would end the game
}

function drawGame(): void {
  const game = loaded?.live.game;
  canvas.classList.toggle('empty', !game);
  if (!loaded || !game) return;
  const { framebuffer, palette } = game.screen(); // the next look draws over whatever we add
  if (loaded.font) drawCaptions(framebuffer, loaded.font, loaded.live.captions.shown);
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

const clock = new TicClock();
function frame(time: number): void {
  requestAnimationFrame(frame);
  const live = loaded?.live;
  const due = clock.ticsDue(time);
  for (let i = 0; i < due && live; i++) {
    live.captions.tick();
    for (let n = tempo(live.backlog); n > 0 && live.backlog > 0; n--) live.tick();
  }
  drawGame();
  drawPanel();
}
requestAnimationFrame(frame);

window.__webmcp = {
  tics: () => loaded?.live.tic ?? 0,
  backlog: () => loaded?.live.backlog ?? 0,
  screenHash: () => loaded?.live.game?.screenHash() ?? 0,
};

if (!document.modelContext) {
  toolsText.textContent = `This browser doesn’t have WebMCP, so an agent can’t play here.${isSecureContext ? ' In Chrome 149 or later, turn on chrome://flags/#enable-webmcp-testing.' : ' It needs a page that came over HTTPS.'}`;
} else {
  toolsText.textContent = 'They’ll be ready once you’ve picked a WAD file.';
}

/** The WAD from last time, if there was one. */
const lastTime = (async () => {
  const saved = await loadWad(await database);
  if (saved) await openWad(saved);
})();
document.modelContext?.waitForToolsUntil?.(lastTime);
try {
  await lastTime;
} catch (err) {
  trouble = `Couldn’t open the WAD from last time: ${reason(err)}`;
} finally {
  busy = false;
}
