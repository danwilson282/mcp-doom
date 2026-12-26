// One showing of a recording: the game played again, with its sound, and
// filmed as it goes. It keeps the three together, puts a title before and the
// results after, and knows when it's over.
import type { AgentName } from '../../../agent/agentName';
import { CREDITS_TICS, RESULTS_TICS, TITLE_TICS } from '../../../agent/config/limits';
import type { HeadlessGame } from '../../../agent/HeadlessGame';
import { type Recording, recordedTics } from '../../../agent/recording';
import type { Results } from '../../../agent/score';
import { Random } from '../../../core/math/random';
import { SCREENHEIGHT } from '../../../core/render/Framebuffer';
import { Melt } from '../../../core/ui/wipe';
import type { CopyGame, LiveView } from './live';
import type { ReplaySound } from './sound';
import type { VideoRecorder } from './video';

/** How long the last picture stays, in tics: a film that stops dead on the last shot cuts off its sound. */
export const LINGER = 70;

/** What's on, in this order. Each melts into the next. */
export type Scene = 'title' | 'game' | 'results' | 'credits';
/** How long each stays, once it's all there. The game's is after its last tic. */
const TICS: Readonly<Record<Scene, number>> = { title: TITLE_TICS, game: LINGER, results: RESULTS_TICS, credits: CREDITS_TICS };

/** The original rolled dice for each melt. Ours always start in the same place, so they're all alike. */
const newMelt = (): Melt => new Melt(SCREENHEIGHT, new Random());
/** How long a melt takes, in tics. */
export const MELT_TICS = ((): number => {
  const melt = newMelt();
  let tics = 0;
  while (!melt.ticker()) tics++;
  return tics;
})();

/** What a finished run came to, and who played it. */
export interface Ending {
  readonly results: Results;
  readonly agent: AgentName;
}

export type ReplayGame = CopyGame & Pick<HeadlessGame, 'game'>;
type Sound = Pick<ReplaySound, 'tick' | 'pause' | 'resume' | 'close'>;
type Film = Pick<VideoRecorder, 'draw' | 'pause' | 'resume' | 'finish' | 'cancel'>;

export class Replay<G extends ReplayGame = ReplayGame> {
  /** Nothing more will happen. The film may take a moment longer: see `finished`. */
  over = false;
  /** The video, once it's ready; null until then, or if there won't be one. */
  film: Blob | null = null;
  /** Why there's no video, or null. */
  problem: string | null = null;
  /** Resolves once it's over and the film is ready. */
  readonly finished: Promise<void>;
  private readonly scenes: readonly Scene[];
  /** Which of them is on. */
  private at = 0;
  /** What's left of its time. */
  private left: number;
  /** While it's still melting in, how that's going, and how long it has to go. */
  private melt: Melt | null = null;
  private meltLeft = 0;
  private broken = false;
  private readonly length: number;
  private finish = (): void => {};

  /** `view` is ready to play `recording`. `sound` and `camera` are null if the browser can't. It shows `ending`'s results, if it has one. `titled` is whether there's a title picture to open on. */
  constructor(
    readonly recording: Recording,
    readonly view: LiveView<G>,
    private readonly sound: Sound | null,
    private readonly camera: Film | null,
    readonly ending: Ending | null = null,
    titled = false,
  ) {
    this.scenes = [...(titled ? (['title'] as const) : []), 'game', ...(ending ? (['results'] as const) : []), 'credits'];
    this.left = TICS[this.scenes[0]!];
    this.length = this.ticsLeft;
    this.finished = new Promise<void>((resolve) => (this.finish = resolve)).then(() => this.develop());
  }

  /** Whether there's a video being made. */
  get filming(): boolean {
    return this.camera !== null && this.film === null && this.problem === null;
  }

  /** What's on, or melting in. When it's over, the game's last picture. */
  get scene(): Scene {
    return this.over ? 'game' : this.scenes[this.at]!;
  }

  /** What's melting away to show it, or null. */
  get from(): Scene | null {
    return this.melt && !this.over ? this.scenes[this.at - 1]! : null;
  }

  /** How far each strip of that has fallen: see `Melt`. */
  get fallen(): readonly number[] {
    return this.melt?.fallen ?? [];
  }

  /** How long until it's over. A little longer, if there are last words to read. */
  get ticsLeft(): number {
    const later = this.scenes.slice(this.at + 1).reduce((sum, scene) => sum + MELT_TICS + TICS[scene], 0);
    return this.view.backlog + this.meltLeft + Math.max(this.left, 0) + later;
  }

  /** How much of it has played, from 0 to 1. */
  get progress(): number {
    return 1 - this.ticsLeft / this.length;
  }

  /** A 35th of a second. */
  tick(): void {
    if (this.over) return;
    const { view } = this;
    // The game waits for the title to melt away. Its music doesn't.
    const playing = this.scene === 'game' && !this.melt;
    const moved = playing && view.backlog > 0;
    if (playing) {
      view.captions.tick();
      view.tick();
    }
    if (view.game) this.hear(view.game.game, moved);
    if (this.melt) {
      this.melt.ticker();
      if (--this.meltLeft === 0) this.melt = null;
      return;
    }
    if (moved || --this.left > 0 || (playing && !view.captions.quiet)) return;
    this.next();
  }

  /** On to the next scene, or that was the last. */
  private next(): void {
    if (this.at === this.scenes.length - 1) {
      this.over = true;
      this.finish();
      return;
    }
    this.at++;
    this.left = TICS[this.scene];
    this.melt = newMelt();
    this.meltLeft = MELT_TICS;
  }

  /** Whether it has no sound, or lost it. */
  get silent(): boolean {
    return this.sound === null || this.broken;
  }

  /** A sound that can't be played mustn't stop the picture. */
  private hear(game: G['game'], moved: boolean): void {
    if (this.silent) return;
    try {
      this.sound!.tick(game, moved);
    } catch (err) {
      console.warn('the sound broke:', err);
      this.broken = true;
    }
  }

  /** Call when the picture has been drawn. */
  draw(): void {
    if (!this.over) this.camera?.draw();
  }

  /** For a hidden tab, which gets no frames: without this, the film would show a still for as long as you were away. */
  pause(): void {
    if (this.over) return;
    this.camera?.pause();
    this.sound?.pause();
  }

  resume(): void {
    if (this.over) return;
    this.sound?.resume();
    this.camera?.resume();
  }

  /** Stops early. */
  close(): void {
    if (this.over) return;
    this.over = true;
    this.camera?.cancel();
    this.sound?.close();
  }

  private async develop(): Promise<void> {
    try {
      this.film = (await this.camera?.finish()) ?? null;
    } catch (err) {
      this.problem = err instanceof Error ? err.message : String(err);
    }
    this.sound?.close(); // not before: a recorder with no sound coming in may stop short
  }
}
