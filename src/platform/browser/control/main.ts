// The control room page: the user's side of a run. It picks the level, shows
// the agent's game as it's played, and decides on another attempt. The web
// server behind it is src/platform/mcp/controlRoom.ts.
//
// The picture is this page's own: LiveView (live.ts) plays the agent's
// inputs on a game that runs right here. A replay is a second one, beside it:
// the agent may still be playing. When a level ends, its replay starts by
// itself, and is filmed as it plays (video.ts).
import { type AgentName, agentText, NOBODY } from '../../../agent/agentName';
import { HeadlessGame, type Snapshot } from '../../../agent/HeadlessGame';
import { type Entry, levelsOf, standings } from '../../../agent/leaderboard';
import { checkWad, parseRecording, type Recording, wadHash } from '../../../agent/recording';
import type { Attempt } from '../../../agent/run';
import type { RecordingInfo } from '../../../agent/runStore';
import { type Results, resultRows } from '../../../agent/score';
import type { Stopped } from '../../../agent/turn';
import { TICRATE } from '../../../core/game';
import { SCREENHEIGHT, SCREENWIDTH } from '../../../core/render/Framebuffer';
import posterUrl from '../../../../MCP-Doom.png';
import { type Font, loadFont } from '../../../core/ui/font';
import { Wad } from '../../../core/wad';
import type { RoomMessage } from '../../mcp/controlRoom';
import workletUrl from '../opl/worklet?worker&url';
import { blit, buildPaletteLut } from '../blit';
import { TicClock } from '../loop';
import { fitCanvas } from '../scale';
import { drawCaptions } from './captions';
import { drawAddress, drawCredits } from './credits';
import { LiveView, tempo } from './live';
import { contain, drawMelt } from './melt';
import { type Ending, Replay, type Scene } from './replay';
import { drawResultsCard, markText, scoreText } from './resultsCard';
import { ReadySound, ReplaySound } from './sound';
import { pickFormat, VIDEO_HEIGHT, VIDEO_WIDTH, type VideoFormat, videoName, VideoRecorder } from './video';
import { within } from './within';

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
  /** What the agent is saying: the box at the top, and the one at the bottom. */
  captions(): readonly (string | null)[];
  /** Whether the results are in the picture. */
  results(): boolean;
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
const abandon = find('abandon', HTMLButtonElement);
const sure = find('sure', HTMLDialogElement);
const restart = find('restart', HTMLButtonElement);
const start = find('start', HTMLFormElement);
const map = find('map', HTMLSelectElement);
const skill = find('skill', HTMLSelectElement);
const watch = find('watch', HTMLFormElement);
const recording = find('recording', HTMLSelectElement);
const watching = find('watching', HTMLElement);
const replayText = find('replay', HTMLElement);
const filming = find('filming', HTMLProgressElement);
const back = find('back', HTMLButtonElement);
const end = find('end', HTMLElement);
const endTitle = find('endTitle', HTMLElement);
const endText = find('endText', HTMLElement);
const score = find('score', HTMLElement);
const mark = find('mark', HTMLElement);
const figures = find('figures', HTMLTableElement);
const download = find('download', HTMLAnchorElement);
const again = find('again', HTMLButtonElement);

const who = find('who', HTMLFormElement);
const model = find('model', HTMLInputElement);
const effort = find('effort', HTMLInputElement);
const board = find('board', HTMLDialogElement);
const boardLevel = find('boardLevel', HTMLSelectElement);
const boardEmpty = find('boardEmpty', HTMLElement);
const boardTable = find('standings', HTMLTableElement);

/** A canvas to draw on, out of sight. */
function newCanvas(width: number, height: number): CanvasRenderingContext2D {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element.getContext('2d', { alpha: false })!;
}
canvas.width = SCREENWIDTH;
canvas.height = SCREENHEIGHT;
const stageCtx = canvas.getContext('2d')!;
/** The game's picture, on its way to a canvas. */
function newFrame(): { readonly image: ImageData; readonly words: Uint32Array } {
  const image = stageCtx.createImageData(SCREENWIDTH, SCREENHEIGHT);
  return { image, words: new Uint32Array(image.data.buffer) };
}
type Frame = ReturnType<typeof newFrame>;
const stageFrame = newFrame();
/**
 * One side of a melt, as big as the video: the title picture has detail to
 * lose. Each side has a small canvas and a frame of its own. Safari copies a
 * canvas some time after it's asked to, so if both sides shared one, both
 * would come out as whichever was drawn last.
 */
const newSheet = () => ({ large: newCanvas(VIDEO_WIDTH, VIDEO_HEIGHT), small: newCanvas(SCREENWIDTH, SCREENHEIGHT), frame: newFrame() });
type Sheet = ReturnType<typeof newSheet>;
const sheets = [newSheet(), newSheet()] as const;

let connected = false;
/** Who's playing, as far as anyone's said. */
let agent: AgentName = NOBODY;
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
const lumps = Wad.fromBuffer(wad);
/** Without one there are no captions: a WAD can leave it out. */
let font: Font | null = null;
try {
  font = loadFont(lumps);
} catch (err) {
  console.warn(`no captions: ${String(err)}`);
}

/** How the results are coloured: the WAD's shades, and its palette with no tint of red or gold left over from the game. */
const shades = lumps.getLump('COLORMAP');
const plainPalette = lumps.getLump('PLAYPAL').subarray(0, 768);

/** The attempt being played back, or null when we're with the agent. */
let replay: Replay<HeadlessGame> | null = null;
/** Which recording it is, as `/recording` takes it. */
let watched = '';
/** The recording of the level the agent has just finished, or null. */
let ending: string | null = null;
/** What this browser's videos are, or null if it can't make them. */
const format: VideoFormat | null = typeof MediaRecorder === 'undefined' ? null : pickFormat((type) => MediaRecorder.isTypeSupported(type));
/** Started at a click, for when the replay opens by itself. */
const ready = new ReadySound();
addEventListener('click', () => ready.click(), { capture: true }); // before any button's own work

const showing = (): LiveView<HeadlessGame> => replay?.view ?? live;

const STOPPED: Readonly<Record<Stopped, string>> = {
  done: 'did all of it',
  limit: 'stopped: long enough, with a monster in view',
  hurt: 'stopped: it was hurt',
  monster: 'stopped: a monster came into view',
  died: 'it died',
  completed: 'it reached the exit',
};
/** Minutes and seconds: 1:05. */
const clockTime = (tics: number): string => {
  const whole = Math.ceil(tics / TICRATE);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};
const seconds = (tics: number): string => `${(tics / TICRATE).toFixed(1)} s`;
const attemptLine = ({ number, tics, state }: Attempt): string => `${number}: ${state}, ${seconds(tics)}`;

const title = (name: string, level: number, attempt: number): string => `${name}, difficulty ${level + 1}, attempt ${attempt}`;

function nowText(): string {
  if (!connected) return 'Agent disconnected';
  if (live.state === 'choosing') return 'The agent is waiting for you';
  if (live.backlog > 0) return 'The agent is moving';
  return { playing: 'The agent is thinking', died: 'The agent died', abandoned: 'You abandoned the attempt', completed: 'The agent finished the level' }[live.state];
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
  set(problem, showing().problem ?? replay?.problem ?? refused ?? '');
  set(turn, live.turn ? `${live.turn.slip}\n${STOPPED[live.turn.result.stopped]}, ${live.turn.result.tics} of ${live.turn.result.asked} tics` : 'none yet');
  set(attempts, [...live.attempts.map(attemptLine), ...(live.results ? [scoreText(live.results.score)] : [])].join('\n'));
  history.hidden = state === 'choosing';
  abandon.hidden = !connected || state !== 'playing';
  if (abandon.hidden && sure.open) sure.close('no'); // it ended while they were thinking
  restart.hidden = !connected || !over || (state !== 'died' && state !== 'abandoned');
  start.hidden = !connected || !over;
  watch.hidden = recording.options.length === 0;
  watching.hidden = !replay && !opening;
  back.hidden = !replay;
  if (replay) {
    const { recording: { start: { map: name, skill: difficulty }, attempt }, view, over: ended } = replay;
    const film = ended || !replay.filming ? '' : `\nVideo: ${Math.floor(replay.progress * 100)}%, ready in ${clockTime(replay.ticsLeft)}\nFilming as it plays. Keep this tab in view.`;
    set(replayText, `${title(name, difficulty, attempt)}\n${seconds(view.tic)}${view.backlog ? '' : `, the end: ${view.state}`}${film}`);
  } else if (opening) {
    set(replayText, 'Getting the replay ready');
  }
  drawProgress();
  drawEnd(set);
}

/** The bar: how much of the video is made. With no value it only shows that something's happening. */
function drawProgress(): void {
  filming.hidden = replay ? !replay.filming : !opening;
  if (replay && !replay.over) filming.value = replay.progress;
  else filming.removeAttribute('value');
}

/** The results on the page now, so as not to build the same table every frame. */
let resultsShown: Results | null = null;
function drawResults(results: Results | null): void {
  if (results === resultsShown) return;
  resultsShown = results;
  score.textContent = results && scoreText(results.score);
  mark.textContent = results && markText(results.score);
  figures.replaceChildren(
    ...(results ? resultRows(results) : []).map(([what, how, points]) => {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = what;
      row.append(heading);
      for (const text of [how, points]) row.insertCell().textContent = text;
      return row;
    }),
  );
}

/** The screen at the end of a level, or of a replay. */
function drawEnd(set: (element: HTMLElement, text: string) => void): void {
  const { film = null, over = false } = replay ?? {};
  end.hidden = replay ? !over : !ending || opening;
  if (end.hidden) return;
  drawResults(replay && watched !== ending ? null : live.results); // an earlier attempt has none
  if (replay) {
    set(endTitle, 'The end');
    set(endText, film ? `Your video is ready: ${(film.size / 1e6).toFixed(1)} MB${replay.silent ? ', with no sound: the browser wouldn’t start it' : ''}` : !format ? 'This browser can’t make a video of it.' : replay.problem ? 'The browser couldn’t make the video. Watch it again to have another go.' : 'Finishing the video');
  } else {
    set(endTitle, `${agent.model ? agentText(agent) : 'The agent'} finished the level!`);
    set(endText, 'Watch how it went, with its commentary, and keep the video.');
  }
  set(again, replay ? 'Watch again' : 'Watch the replay');
  download.hidden = !film;
  if (film && replay && format && !download.href) {
    download.href = URL.createObjectURL(film);
    download.download = videoName(replay.recording, format.extension);
  }
}

/** What a replay opens on, or null if it won't load. */
const poster = attemptTo(async () => {
  const picture = new Image();
  picture.src = posterUrl;
  await within(picture.decode(), 5000, 'the title picture didn’t load');
  return picture;
});
let posterPicture: HTMLImageElement | null = null;
void poster.then((picture) => (posterPicture = picture));

/** Draws the game, or a screen that goes over it, on `ctx`, by way of `frame`. */
function drawFrame(ctx: CanvasRenderingContext2D, { image, words }: Frame, playing: HeadlessGame, view: LiveView<HeadlessGame>, scene: Scene): void {
  const { framebuffer, palette } = playing.screen(); // the next look draws over whatever we add
  const card = scene === 'results' ? replay?.ending : null;
  const plain = font && (card || scene === 'credits');
  if (font && card) drawResultsCard(framebuffer, font, shades, card);
  else if (font && scene === 'credits') drawCredits(framebuffer, font);
  else if (font) drawCaptions(framebuffer, font, view.captions.shown);
  blit(framebuffer, buildPaletteLut(plain ? plainPalette : palette), words);
  ctx.putImageData(image, 0, 0);
}

/** Draws a scene as big as the video. */
function drawSheet({ large: sheet, small, frame }: Sheet, playing: HeadlessGame, view: LiveView<HeadlessGame>, scene: Scene): HTMLCanvasElement {
  if (scene === 'title' && posterPicture) {
    const { x, y, width, height } = contain(posterPicture.naturalWidth, posterPicture.naturalHeight, VIDEO_WIDTH, VIDEO_HEIGHT);
    sheet.fillStyle = '#000';
    sheet.fillRect(0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);
    sheet.imageSmoothingEnabled = true;
    sheet.imageSmoothingQuality = 'high';
    sheet.drawImage(posterPicture, x, y, width, height);
  } else {
    drawFrame(small, frame, playing, view, scene);
    sheet.imageSmoothingEnabled = false; // sharp blocks, not a blur
    sheet.drawImage(small.canvas, 0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);
    if (scene === 'credits') drawAddress(sheet);
  }
  return sheet.canvas;
}

/** Changing a canvas's size clears it, so only if it's different. */
function resizeStage(width: number, height: number): void {
  if (canvas.width === width && canvas.height === height) return;
  canvas.width = width;
  canvas.height = height;
}

/** The picture: `scene`, or `from` melting into it. */
function drawStage(view: LiveView<HeadlessGame>, scene: Scene = 'game', from: Scene | null = null, fallen: readonly number[] = []): void {
  canvas.classList.toggle('empty', !view.game);
  if (!view.game) return;
  if ((scene === 'game' || scene === 'results') && !from) {
    resizeStage(SCREENWIDTH, SCREENHEIGHT);
    drawFrame(stageCtx, stageFrame, view.game, view, scene);
    return;
  }
  resizeStage(VIDEO_WIDTH, VIDEO_HEIGHT);
  const to = drawSheet(sheets[0], view.game, view, scene);
  if (from) drawMelt(stageCtx, drawSheet(sheets[1], view.game, view, from), to, fallen, SCREENHEIGHT);
  else stageCtx.drawImage(to, 0, 0);
}

function fit(): void {
  const { cssWidth, cssHeight } = fitCanvas(stage.clientWidth, stage.clientHeight, devicePixelRatio);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
}
addEventListener('resize', fit);
fit();

/** A recording's address, after `/recording?`. */
const queryFor = ({ run, attempt }: RecordingInfo): string => `run=${run}&attempt=${attempt}`;

/** Fills the list of replays, keeping what's chosen. */
async function listRecordings(): Promise<readonly RecordingInfo[]> {
  try {
    const answer = await fetch('/recordings');
    if (!answer.ok) return [];
    const chosen = recording.value;
    const infos = (await answer.json()) as RecordingInfo[]; // from our own server
    recording.replaceChildren(
      ...infos.map((info) => {
        const { attempt, map: name, state, tics } = info;
        return new Option(`${name} #${attempt}: ${state === 'playing' ? 'unfinished' : state}, ${seconds(tics)}`, queryFor(info));
      }),
    );
    if (infos.some((info) => chosen === queryFor(info))) recording.value = chosen;
    return infos;
  } catch {
    return []; // the server has gone: the page says so already
  }
}

/** Back to the agent. */
function closeReplay(): void {
  replay?.close();
  replay = null;
  if (download.href) URL.revokeObjectURL(download.href); // or the browser would keep the whole video
  download.removeAttribute('href');
}

/** `make`'s, or null if it can't: a replay with no sound, or no film, is still worth watching. */
async function attemptTo<T>(make: () => T | Promise<T>): Promise<T | null> {
  try {
    return await make();
  } catch (err) {
    console.warn(err);
    return null;
  }
}

/** What a recording's run came to, if this is the attempt that finished it: only that one ends on the results. */
async function endingFor(which: string, { state }: Recording): Promise<Ending | null> {
  if (state !== 'completed') return null;
  if (which === ending) return live.results && { results: live.results, agent }; // the server may still be writing them down
  const answer = await fetch(`/results?${which}`);
  if (!answer.ok) throw new Error(await answer.text());
  const { results, agent: player } = (await answer.json()) as { results: Results | null; agent: AgentName }; // from our own server
  return results && { results, agent: player };
}

/** Whether a replay is being set out: it takes a moment, and buttons can be clicked twice. */
let opening = false;
/** Shows a recording, and films it. If it wasn't `asked` for by a click, and there's no sound, it doesn't: a click is likely to bring it back. */
async function watchRecording(which: string, asked: boolean): Promise<void> {
  if (opening) return;
  const speakers = ready.take();
  if (!asked && !speakers) return;
  opening = true;
  refused = null;
  closeReplay();
  try {
    const answer = await fetch(`/recording?${which}`);
    if (!answer.ok) throw new Error(await answer.text());
    const chosen = parseRecording(await answer.json());
    checkWad(chosen, hash);
    const view = new LiveView(({ map: name, skill: level, nomonsters, loadout }) => new HeadlessGame({ wad, map: name, skill: level, nomonsters, loadout }));
    view.replay(chosen);
    const finish = await attemptTo(() => endingFor(which, chosen));
    const sound = speakers && (await attemptTo(() => ReplaySound.open(lumps, workletUrl, speakers)));
    if (!asked && !sound) return;
    const titled = (await poster) !== null;
    drawStage(view, titled ? 'title' : 'game'); // or the film would open on the picture that was up before
    const camera = format && (await attemptTo(() => new VideoRecorder(canvas, sound?.stream ?? null, format)));
    replay = new Replay(chosen, view, sound, camera, finish, titled);
    watched = which;
    if (document.hidden) replay.pause();
    clock.reset(); // it starts now, not when we began loading it
  } catch (err) {
    refused = err instanceof Error ? err.message : String(err);
  } finally {
    opening = false;
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves once the user is looking at this tab: a hidden one can't start a sound, and gets no frames to film. */
const inView = (): Promise<void> =>
  new Promise((resolve) => {
    const check = (): void => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', check);
      resolve();
    };
    document.addEventListener('visibilitychange', check);
    check();
  });

/** The level's over: finds its recording, and shows it if the browser will let us make a noise. If not, the end screen has a button. */
async function showEnding(): Promise<void> {
  const { attempts: [...all] } = live;
  const last = all.at(-1)!;
  for (let tries = 0; tries < 20 && live.state === 'completed'; tries++) {
    const infos = await listRecordings();
    // The newest run may be another agent's, and ours may not be saved yet.
    const found = infos.find((info) => info.map === playing?.map && info.skill === playing.skill && info.attempt === last.number && info.tics === last.tics && info.state === 'completed');
    if (found) {
      const which = queryFor(found);
      if (ending === which) return; // the connection dropped and came back: we've shown it
      ending = which;
      await inView();
      if (ending === which && !replay) await watchRecording(which, false);
      return;
    }
    await wait(250);
  }
}

watch.addEventListener('submit', (event) => {
  event.preventDefault();
  void watchRecording(recording.value, true);
});
again.addEventListener('click', () => {
  const which = replay ? watched : ending;
  if (which) void watchRecording(which, true);
});
back.addEventListener('click', closeReplay);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return replay?.pause();
  clock.reset(); // the time away never happened
  replay?.resume();
});

function showAgent(name: AgentName): void {
  agent = name;
  for (const [input, text] of [[model, name.model], [effort, name.effort]] as const) if (input !== document.activeElement) input.value = text ?? '';
}
who.addEventListener('change', () => void decide('/agent', { model: model.value, effort: effort.value }));
who.addEventListener('submit', (event) => {
  event.preventDefault(); // Enter has already changed it
});

const levelName = ({ map: name, skill: level }: Pick<Entry, 'map' | 'skill'>): string => `${name}, difficulty ${level + 1}`;
let entries: readonly Entry[] = [];
/** The leaderboard, for the level that's chosen, or all of them. */
function drawBoard(): void {
  const rows = standings(entries.filter((entry) => !boardLevel.value || levelName(entry) === boardLevel.value));
  boardEmpty.hidden = rows.length > 0;
  boardTable.hidden = rows.length === 0;
  boardTable.tBodies[0]!.replaceChildren(
    ...rows.map(({ agent: player, best, averageMark, finished, runs }, i) => {
      const row = document.createElement('tr');
      row.insertCell().textContent = `${i + 1}`;
      const name = document.createElement('th');
      name.scope = 'row';
      name.textContent = agentText(player);
      row.append(name);
      const total = row.insertCell();
      total.className = 'score';
      total.textContent = best?.result ? `${best.result.score}` : '-';
      for (const text of [best ? levelName(best) : '-', averageMark === null ? '-' : `${averageMark}`, `${finished} of ${runs}`]) row.insertCell().textContent = text;
      return row;
    }),
  );
}
boardLevel.addEventListener('change', drawBoard);
find('openBoard', HTMLButtonElement).addEventListener('click', async () => {
  try {
    const answer = await fetch('/leaderboard');
    if (!answer.ok) throw new Error(await answer.text());
    entries = (await answer.json()) as Entry[]; // from our own server
  } catch (err) {
    refused = err instanceof Error ? err.message : String(err);
    return;
  }
  boardLevel.replaceChildren(new Option('All levels', ''), ...levelsOf(entries).map((played) => new Option(levelName(played))));
  drawBoard();
  board.showModal();
});

const events = new EventSource('/events'); // reconnects by itself
events.onmessage = ({ data }: MessageEvent<string>) => {
  const message = JSON.parse(data) as RoomMessage; // from our own server
  if (message.type === 'hello') {
    // A new connection, and perhaps a new server: it tells us everything again.
    if (message.wad !== hash) return location.reload(); // it's on another WAD, and all our pictures are the old one's
    connected = true;
    live.reset();
    showAgent(NOBODY);
    map.replaceChildren(...message.maps.map((name) => new Option(name)));
    void listRecordings();
    return;
  }
  if (message.type === 'agent') return showAgent(message.agent);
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
abandon.addEventListener('click', () => {
  sure.returnValue = 'no'; // it keeps the last answer, and Escape doesn't change it
  sure.showModal();
});
sure.addEventListener('close', () => {
  if (sure.returnValue === 'yes') void decide('/abandon', {});
});
restart.addEventListener('click', () => void decide('/restart', {}));

/** The live game's state when we last looked. */
let stateSeen = live.state;
/** Another attempt has begun, or ended. */
function changed(): void {
  if (live.state === 'completed') return void showEnding();
  if (live.state === 'playing') ending = null;
  void listRecordings();
}

/** One tic of the page's time. The agent's game goes on under a replay, faster if it's behind. */
function runTic(): void {
  live.captions.tick();
  for (let i = tempo(live.backlog); i > 0 && live.backlog > 0; i--) live.tick();
  if (live.state !== stateSeen) {
    stateSeen = live.state;
    changed();
  }
  replay?.tick();
}
function draw(): void {
  drawStage(showing(), replay?.scene, replay?.from, replay?.fallen);
  drawPanel();
}

const clock = new TicClock();
let paused = false;
function frame(time: number): void {
  requestAnimationFrame(frame);
  if (document.hidden) return; // a browser gives a hidden tab no frames, or very few
  if (paused) return drawPanel();
  const due = clock.ticsDue(time);
  for (let i = 0; i < due; i++) runTic();
  draw();
  if (due > 0) replay?.draw(); // the screen may be faster than the game: film each picture once
}
requestAnimationFrame(frame);

window.__control = {
  tics: () => live.attempts.at(-1)?.tics ?? 0,
  backlog: () => live.backlog,
  hash: () => showing().game?.hash() ?? 0,
  screenHash: () => showing().game?.screenHash() ?? 0,
  problem: () => showing().problem,
  shownTics: () => showing().tic,
  captions: () => showing().captions.shown,
  results: () => replay?.scene === 'results',
  pause: () => {
    paused = true;
  },
  runTics: (n) => {
    for (let i = 0; i < n; i++) runTic();
    draw();
    replay?.draw();
  },
};
