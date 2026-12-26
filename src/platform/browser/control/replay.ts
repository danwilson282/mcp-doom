// One showing of a recording: the game played again, with its sound, and
// filmed as it goes. It keeps the three together, and knows when it's over.
import type { AgentName } from '../../../agent/agentName';
import { RESULTS_TICS } from '../../../agent/config/limits';
import type { HeadlessGame } from '../../../agent/HeadlessGame';
import { type Recording, recordedTics } from '../../../agent/recording';
import type { Results } from '../../../agent/score';
import type { CopyGame, LiveView } from './live';
import type { ReplaySound } from './sound';
import type { VideoRecorder } from './video';

/** How long the last picture stays, in tics: a film that stops dead on the last shot cuts off its sound. */
export const LINGER = 70;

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
  private left = LINGER;
  private broken = false;
  /** What's left of the results' time. */
  private cardLeft: number;
  private cardUp = false;
  private readonly length: number;
  private finish = (): void => {};

  /** `view` is ready to play `recording`. `sound` and `camera` are null if the browser can't. It finishes on `ending`'s results, if it has one. */
  constructor(
    readonly recording: Recording,
    readonly view: LiveView<G>,
    private readonly sound: Sound | null,
    private readonly camera: Film | null,
    private readonly ending: Ending | null = null,
  ) {
    this.cardLeft = ending ? RESULTS_TICS : 0;
    this.length = recordedTics(recording) + LINGER + this.cardLeft;
    this.finished = new Promise<void>((resolve) => (this.finish = resolve)).then(() => this.develop());
  }

  /** Whether there's a video being made. */
  get filming(): boolean {
    return this.camera !== null && this.film === null && this.problem === null;
  }

  /** The results, while it's time to show them; null before, and when it's over. */
  get card(): Ending | null {
    return this.cardUp && !this.over ? this.ending : null;
  }

  /** How long until it's over. A little longer, if there are last words to read. */
  get ticsLeft(): number {
    return this.view.backlog + Math.max(this.left, 0) + this.cardLeft;
  }

  /** How much of it has played, from 0 to 1. */
  get progress(): number {
    return 1 - this.ticsLeft / this.length;
  }

  /** A 35th of a second. */
  tick(): void {
    if (this.over) return;
    const { view } = this;
    const moved = view.backlog > 0;
    view.captions.tick();
    view.tick();
    if (view.game) this.hear(view.game.game, moved);
    if (this.cardUp) this.cardLeft--;
    else if (moved || --this.left > 0 || !view.captions.quiet) return;
    else this.cardUp = true;
    if (this.cardLeft > 0) return;
    this.over = true;
    this.finish();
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
