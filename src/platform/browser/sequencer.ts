// The conductor: walks a song's events and hands each to the synth, with the
// exact time to play it.
//
// There are two clocks. JavaScript's timers are late whenever the page is
// busy, and you'd hear it. The sound hardware's never is, and WebAudio takes
// orders for it in advance. So `pump`, called by a timer about ten times a
// second, hands over everything due in the next half second: a late timer
// does no harm as long as it's not that late.
import type { MusicEvent, Song } from '../../core/audio';

/** How far ahead of the clock events are handed over, in seconds. */
export const LOOKAHEAD = 0.5;
/** A song starts this far from now, so its first notes aren't already late. */
export const START_DELAY = 0.05;

/** What plays the notes. Times are the audio clock's, in seconds. */
export interface Synth {
  /** Does `event` at `when`. Called in order of time. */
  play(event: MusicEvent, when: number): void;
  /** Stops every note, and forgets the ones it's been told of but hasn't played. The instruments chosen stay. */
  silence(): void;
  /** Every channel as it was at first, for a new song. */
  reset(): void;
}

export class Sequencer {
  private song: Song | null = null;
  private looping = false;
  /** The next event to hand over. */
  private next = 0;
  /** When this time through the song began, on the audio clock. */
  private origin = 0;
  /** How far into the song it was paused, or null. */
  private pausedAt: number | null = null;

  constructor(
    private readonly synth: Synth,
    /** The audio clock, in seconds. */
    private readonly now: () => number,
  ) {}

  /** Whether there's a song on, paused or not. */
  get playing(): boolean {
    return this.song !== null;
  }

  /** Plays `song` from the start, instead of whatever's on. */
  start(song: Song, looping: boolean): void {
    this.stop();
    this.song = song;
    this.looping = looping;
    this.next = 0;
    this.origin = this.now() + START_DELAY;
    this.pausedAt = null;
    this.pump();
  }

  stop(): void {
    this.song = null;
    this.synth.silence();
    this.synth.reset();
  }

  /** Hands over what's due soon. Call it often. */
  pump(): void {
    const { song } = this;
    if (!song || this.pausedAt !== null) return;
    const now = this.now();
    for (;;) {
      const event = song.events[this.next];
      const time = event ? event.time : song.length;
      // Too late for this one: the page was stuck for longer than we work
      // ahead. Move the rest of the song along, or it would all come at once.
      this.origin = Math.max(this.origin, now - time);
      const when = this.origin + time;
      if (event) {
        if (when > now + LOOKAHEAD) return;
        this.synth.play(event, when);
        this.next++;
      } else if (this.looping && song.length > 0) {
        if (when > now + LOOKAHEAD) return;
        this.next = 0;
        this.origin = when;
      } else {
        if (when <= now) this.song = null; // it's been heard to the end
        return;
      }
    }
  }

  pause(): void {
    const { song } = this;
    if (!song || this.pausedAt !== null) return;
    // Where the listener is, which is behind what's been handed over: maybe
    // so far that we've started the next time round and they haven't.
    let at = this.now() - this.origin;
    if (at < 0 && this.looping) at += song.length;
    this.pausedAt = Math.max(0, at);
    this.synth.silence();
  }

  resume(): void {
    const { song, pausedAt } = this;
    if (!song || pausedAt === null) return;
    this.pausedAt = null;
    this.origin = this.now() + START_DELAY - pausedAt;
    const next = song.events.findIndex((e) => e.time >= pausedAt);
    this.next = next < 0 ? song.events.length : next;
    this.pump();
  }
}
