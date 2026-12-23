// Keeps the music playing what the game wants. The game says which song
// (`Game#music`); this finds it in the WAD and has the sequencer play it.
// Our I_PlaySong, I_PauseSong and I_StopSong (i_sound.c).
import type { Song } from '../../core/audio';
import type { GameMusic } from '../../core/game';
import type { Sequencer } from './sequencer';

export class MusicPlayer {
  private sequencer: Pick<Sequencer, 'playing' | 'start' | 'stop' | 'pause' | 'resume' | 'pump'> | null = null;
  /** Finds a song in the WAD. */
  private find: (lump: string) => Song | null = () => null;
  /** What we last did something about: undefined for nothing yet, or a new WAD. */
  private current: GameMusic | null | undefined = undefined;
  /** Whether the WAD had it. */
  private found = false;
  private paused = false;

  /** `connect` makes a sequencer for the WAD's instruments, or returns null while there can't be one: the page may not make noise yet, or the synth is loading. */
  constructor(private readonly connect: () => MusicPlayer['sequencer']) {}

  /** The songs of a new WAD, on its own instruments. */
  load(find: (lump: string) => Song | null): void {
    this.sequencer?.stop();
    this.sequencer = null;
    this.paused = false;
    this.find = find;
    this.current = undefined;
  }

  /** The lump of the song that's on, or null. */
  get song(): string | null {
    return this.found && this.sequencer?.playing ? (this.current?.lump ?? null) : null;
  }

  /** Call about ten times a second, with the song there should be (`Game#music`), and whether the game is standing still. */
  follow(wanted: GameMusic | null, paused: boolean): void {
    if (!this.sequencer) {
      if (paused) return;
      this.sequencer = this.connect();
      if (!this.sequencer) return;
    }
    if (paused !== this.paused) {
      this.paused = paused;
      if (paused) this.sequencer.pause();
      else this.sequencer.resume();
    }
    if (paused) return;
    if (wanted !== this.current) {
      this.current = wanted;
      const song = wanted && this.read(wanted.lump);
      this.found = song !== null;
      if (wanted && song) this.sequencer.start(song, wanted.looping);
      else this.sequencer.stop();
    }
    this.sequencer.pump();
  }

  private read(lump: string): Song | null {
    try {
      return this.find(lump);
    } catch (err) {
      console.warn(`music ${lump}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }
}
