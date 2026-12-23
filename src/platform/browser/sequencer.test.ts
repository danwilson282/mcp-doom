import { describe, expect, it } from '@jest/globals';
import type { MusicEvent, Song } from '../../core/audio';
import { LOOKAHEAD, Sequencer, START_DELAY, type Synth } from './sequencer';

/** A clock we move by hand, and a synth that writes down what it's told, and when to do it. */
function setup() {
  const clock = { now: 100 };
  const played: { note: number; when: number; toldAt: number }[] = [];
  const calls: string[] = [];
  const synth: Synth = {
    play: (event, when) => void played.push({ note: event.type === 'on' ? event.note : -1, when, toldAt: clock.now }),
    silence: () => void calls.push('silence'),
    reset: () => void calls.push('reset'),
  };
  const sequencer = new Sequencer(synth, () => clock.now);
  /** Moves the clock on by `seconds`, pumping every `every`. */
  const run = (seconds: number, every = 0.1): void => {
    const end = clock.now + seconds;
    while (clock.now < end - 1e-9) {
      clock.now = Math.min(end, clock.now + every);
      sequencer.pump();
    }
  };
  /** What's been played, as [note, seconds since the first pump's start]. */
  const heard = (): [number, number][] => played.map(({ note, when }) => [note, Number((when - 100 - START_DELAY).toFixed(6)) + 0]);
  return { clock, played, calls, sequencer, run, heard };
}
/** A note at each of these times, numbered from 0. */
const song = (length: number, ...times: number[]): Song => ({
  length,
  events: times.map((time, note): MusicEvent => ({ time, channel: 0, type: 'on', note, velocity: 100 })),
});

describe('Sequencer', () => {
  it('hands over each event once, at its exact time, never late and never far ahead', () => {
    const { sequencer, run, played, heard } = setup();
    sequencer.start(song(10, 0, 0.3, 0.31, 2, 2, 5.123), false);
    run(8);
    expect(heard()).toEqual([[0, 0], [1, 0.3], [2, 0.31], [3, 2], [4, 2], [5, 5.123]]);
    for (const { when, toldAt } of played) {
      expect(when).toBeGreaterThanOrEqual(toldAt);
      expect(when - toldAt).toBeLessThanOrEqual(LOOKAHEAD);
    }
  });

  it('a timer that’s late by less than the look-ahead makes no difference', () => {
    const { sequencer, run, heard } = setup();
    sequencer.start(song(5, 0, 1, 1.4, 2, 3), false);
    run(4, LOOKAHEAD - 0.05);
    expect(heard().map(([, at]) => at)).toEqual([0, 1, 1.4, 2, 3]);
  });

  it('later than that, the song waits instead of rushing to catch up', () => {
    const { sequencer, clock, run, played } = setup();
    sequencer.start(song(9, 0, 1, 1.5, 4), false);
    sequencer.pump();
    clock.now += 3; // the page is stuck for 3 seconds
    run(6);
    const [, second, third, fourth] = played;
    expect(second!.when).toBeGreaterThanOrEqual(second!.toldAt);
    expect(third!.when - second!.when).toBeCloseTo(0.5);
    expect(fourth!.when - third!.when).toBeCloseTo(2.5);
  });

  it('loops with no gap, from its length and not its last note', () => {
    const { sequencer, run, heard } = setup();
    sequencer.start(song(1, 0, 0.5), true);
    run(2.4);
    expect(heard()).toEqual([[0, 0], [1, 0.5], [0, 1], [1, 1.5], [0, 2], [1, 2.5]]);
  });

  it('or stops at the end', () => {
    const { sequencer, run, heard } = setup();
    sequencer.start(song(1, 0, 0.5), false);
    expect(sequencer.playing).toBe(true);
    run(3);
    expect(heard()).toHaveLength(2);
    expect(sequencer.playing).toBe(false);
  });

  it('a song with nothing in it, or no length, doesn’t loop for ever', () => {
    const { sequencer, run, played } = setup();
    sequencer.start(song(0), true);
    run(1);
    sequencer.start(song(0, 0), true);
    run(1);
    expect(played).toHaveLength(1);
  });

  it('a new song cuts off the old one, and the synth forgets its instruments', () => {
    const { sequencer, run, calls, heard } = setup();
    sequencer.start(song(9, 0, 1), true);
    run(0.1);
    calls.length = 0;
    sequencer.stop();
    run(5);
    expect(calls).toEqual(['silence', 'reset']);
    expect(heard()).toEqual([[0, 0]]);
  });

  it('pausing is silent; resuming carries on from what was being heard, not from how far ahead it had got', () => {
    const { sequencer, clock, run, played, calls } = setup();
    sequencer.start(song(9, 0, 1, 1.2, 1.4), false);
    run(1.1); // note 1 has been heard; 2 and 3 have been handed over, but not heard
    expect(played.map((p) => p.note)).toEqual([0, 1, 2, 3]);
    calls.length = 0;
    sequencer.pause();
    expect(calls).toEqual(['silence']);
    run(5);
    expect(played).toHaveLength(4);
    sequencer.resume();
    const from = clock.now;
    run(1);
    expect(played.slice(4).map((p) => p.note)).toEqual([2, 3]);
    expect(played[5]!.when - played[4]!.when).toBeCloseTo(0.2);
    expect(played[4]!.when - from).toBeLessThan(0.3);
  });

  it('pausing just before the end of a loop, when the next time round is already handed over', () => {
    const { sequencer, run, played } = setup();
    sequencer.start(song(1, 0, 0.9), true);
    run(0.8);
    expect(played.map((p) => p.note)).toEqual([0, 1, 0]);
    sequencer.pause();
    sequencer.resume();
    run(0.75);
    expect(played.slice(3).map((p) => p.note)).toEqual([1, 0, 1]);
  });
});
