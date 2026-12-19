// The main loop: our D_DoomLoop (d_main.c) and TryRunTics (d_net.c), with
// I_GetTime's arithmetic (i_system.c).
//
// The browser calls us once per display refresh (requestAnimationFrame): 60,
// 120, 144 times a second, or not at all in a hidden tab. Each call we work
// out how many 1/35 s tics are due and run exactly that many, then draw one
// frame. The sim's speed depends only on the clock, never on the display.
import { TICRATE } from '../../core/game';

/**
 * The most tics one frame may run. After a long stall (a hidden tab, a
 * breakpoint) we run one second's worth and drop the rest, rather than
 * fast-forwarding through everything that "should" have happened.
 * Vanilla has no cap: DOS never paused it.
 */
export const MAXCATCHUP = TICRATE;

/**
 * Converts real time into "how many tics are due now". Like vanilla's
 * I_GetTime, it counts tics from the *total* time elapsed since a fixed
 * start, rather than adding up per-frame deltas, so rounding never drifts.
 */
export class TicClock {
  private base: number | null = null;
  /** Tics handed out since `base`: how far the sim has got. */
  private ticsRun = 0;

  /** How many tics to run at time `nowMs` (milliseconds, any origin). */
  ticsDue(nowMs: number): number {
    if (this.base === null) {
      this.base = nowMs; // the first frame only starts the clock
      return 0;
    }
    const target = Math.floor(((nowMs - this.base) * TICRATE) / 1000);
    const due = target - this.ticsRun;
    this.ticsRun = target; // past a stall, the tics beyond the cap are simply forgotten
    return Math.min(due, MAXCATCHUP);
  }

  /** Forgets the past: the next call restarts the count (after a pause). */
  reset(): void {
    this.base = null;
    this.ticsRun = 0;
  }
}

export interface MainLoopOptions {
  /** Asks for a callback at the next display refresh: `requestAnimationFrame` in the shell. */
  requestFrame(callback: (now: number) => void): void;
  /** Runs one tic: build a TicCmd, hand it to the game (TryRunTics' inner loop). */
  runTic(): void;
  /** Draws a frame, after `ticsRun` tics (0 on frames where none were due). */
  draw(ticsRun: number): void;
  /** Start paused: no tics run until `resume` or `runTics` (for tests and the debug hook). */
  paused?: boolean | undefined;
}

/**
 * The loop itself (D_DoomLoop): every display refresh, run the tics that are
 * due, then draw. Pausing stops the tics but not the drawing, so the shell
 * still responds; `runTics` steps the game by an exact count, independent of
 * the clock, which is what deterministic tests and (later) agents want.
 */
export class MainLoop {
  private readonly clock = new TicClock();
  private paused: boolean;

  constructor(private readonly options: MainLoopOptions) {
    this.paused = options.paused ?? false;
  }

  start(): void {
    this.options.requestFrame(this.frame);
  }

  isPaused(): boolean {
    return this.paused;
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.clock.reset(); // the paused time never happened, as far as the sim knows
  }

  /** Runs exactly `n` tics now, whatever the clock says. */
  runTics(n: number): void {
    for (let i = 0; i < n; i++) this.options.runTic();
    this.options.draw(n);
  }

  /** One display refresh. An arrow function so it can be handed to requestFrame as is. */
  private readonly frame = (now: number): void => {
    this.options.requestFrame(this.frame); // ask for the next one first, as rAF loops do
    const due = this.paused ? 0 : this.clock.ticsDue(now);
    for (let i = 0; i < due; i++) this.options.runTic();
    this.options.draw(due);
  };
}
