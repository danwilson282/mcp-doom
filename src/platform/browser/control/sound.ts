// A replay's sound: the same players the game's own page uses (audio.ts,
// music.ts), mixed into one, which goes to the speakers and to the video.
import { type GenMidi, loadSong, loadSound, parseGenMidi, SoundChannels } from '../../../core/audio';
import type { Game } from '../../../core/game';
import type { Wad } from '../../../core/wad';
import { SoundPlayer } from '../audio';
import { MusicPlayer } from '../music';
import { connectFmSynth } from '../opl/fmSynth';
import { Sequencer, type Synth } from '../sequencer';
import { SimpleSynth } from '../simpleSynth';

/** The FM synth, if the WAD has instruments for it and the browser can run it, or else the simple one. */
async function connectSynth(ctx: AudioContext, out: AudioNode, wad: Wad, workletUrl: string): Promise<Synth> {
  if (wad.findLumpIndex('GENMIDI') >= 0) {
    try {
      const bank: GenMidi = parseGenMidi(wad.getLump('GENMIDI'));
      const synth = await connectFmSynth(ctx, out, workletUrl);
      synth.load(bank);
      return synth;
    } catch (err) {
      console.warn('no FM synth, so the simple one:', err);
    }
  }
  return new SimpleSynth(ctx, out);
}

export class ReplaySound {
  /** Everything heard, for the recorder. */
  readonly stream: MediaStream;

  private constructor(
    private readonly ctx: AudioContext,
    private readonly channels: SoundChannels,
    private readonly music: MusicPlayer,
    copy: MediaStreamAudioDestinationNode,
  ) {
    this.stream = copy.stream;
  }

  /** Everything ready to play, so that the first note isn't late. Only once the user has clicked something: until then a browser keeps a page silent, and this would wait for ever. `workletUrl` is the FM synth's script. */
  static async open(wad: Wad, workletUrl: string, ctx = new AudioContext()): Promise<ReplaySound> {
    try {
      const mix = ctx.createGain();
      const copy = ctx.createMediaStreamDestination();
      mix.connect(ctx.destination);
      mix.connect(copy);
      const speakers = new SoundPlayer(() => ctx, () => mix);
      speakers.load((sfx) => loadSound(wad, sfx));
      await speakers.unlock();
      const synth = await connectSynth(ctx, mix, wad, workletUrl);
      const music = new MusicPlayer(() => new Sequencer(synth, () => ctx.currentTime));
      music.load((lump) => loadSong(wad, lump));
      return new ReplaySound(ctx, new SoundChannels(speakers), music, copy);
    } catch (err) {
      void ctx.close();
      throw err;
    }
  }

  /** Call 35 times a second. `moved` is whether the game ran a tic: if not, the sounds it last asked for have been played. */
  tick(game: Game, moved: boolean): void {
    if (moved) this.channels.hear(game);
    this.music.follow(game.music, false);
  }

  /** Stops the audio clock, so everything waits where it is. */
  pause(): void {
    void this.ctx.suspend();
  }

  resume(): void {
    void this.ctx.resume();
  }

  close(): void {
    void this.ctx.close();
  }
}
