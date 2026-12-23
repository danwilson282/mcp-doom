// Who plays what: the chip has nine voices, and songs ask for more. Vanilla's
// sound library is closed source; these are its rules as Chocolate Doom
// (i_oplmusic.c, GPL-2.0-or-later) worked them out.
import { PERCUSSION } from '../../../core/audio/music';

/** A voice that's playing. */
export interface PlayingNote {
  readonly voice: number;
  readonly channel: number;
  /** The key that started it, and that will let it go. */
  readonly key: number;
  /** 1 for an instrument's second voice, which is there to make it fuller. */
  readonly layer: 0 | 1;
}

/** Channels lose their voices from the highest down. VANILLA QUIRK: the drums count as 15, their number in MUS, so they go first. */
function rank(channel: number): number {
  if (channel === PERCUSSION) return 15;
  return channel === 15 ? PERCUSSION : channel;
}

export class VoicePool {
  /** What's playing, the oldest first. */
  notes: PlayingNote[] = [];
  /** The free voices, the longest free first: its last note has had the most time to fade. */
  private readonly free: number[];

  constructor(size: number) {
    this.free = Array.from({ length: size }, (_, i) => i);
  }

  /**
   * Finds voices for a note, and returns them: the first layer's, then the
   * second's if it's `layered` and there's one left. If none is free, one
   * note is cut off, never two.
   */
  start(channel: number, key: number, layered: boolean): number[] {
    if (!this.free.length) this.giveOneUp();
    const layers: (0 | 1)[] = layered ? [0, 1] : [0];
    return layers.flatMap((layer) => {
      const voice = this.free.shift();
      if (voice === undefined) return [];
      this.notes.push({ voice, channel, key, layer });
      return [voice];
    });
  }

  /** Lets go of a channel's key, or of all its keys. Returns the voices that were playing it. */
  stop(channel: number, key?: number): number[] {
    const stopped = this.notes.filter((n) => n.channel === channel && (key === undefined || n.key === key));
    for (const note of stopped) this.release(note);
    return stopped.map((n) => n.voice);
  }

  /** Our version of `ReplaceExistingVoice`: the last in the list that's a second layer, or on as high a channel as the best so far. */
  private giveOneUp(): void {
    let worst = this.notes[0];
    if (!worst) return;
    for (const note of this.notes) if (note.layer || rank(note.channel) >= rank(worst.channel)) worst = note;
    this.release(worst);
  }

  private release(note: PlayingNote): void {
    this.notes = this.notes.filter((n) => n !== note);
    this.free.push(note.voice);
  }
}
