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
import { within } from './within';

/** How long the sound may take to start, in milliseconds. */
const START_LIMIT = 3000;

/**
 * Sound that a click has started, ready for later. A browser only lets a page
 * make a noise in answer to a click, and a replay may open by itself long
 * after the last one. Once started, it can go on.
 */
export class ReadySound {
  private ctx: AudioContext | null = null;

  constructor(private readonly create: () => AudioContext = () => new AudioContext()) {}

  /** Call for every click, there and then. */
  click(): void {
    this.ctx ??= this.create();
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {}); // `open` finds out if it didn't work
  }

  /** Hands it over, or null if there hasn't been a click since the last one. */
  take(): AudioContext | null {
    const { ctx } = this;
    this.ctx = null;
    return ctx;
  }
}

/** The FM synth, if the WAD has instruments for it and the browser can run it, or else the simple one. */
async function connectSynth(ctx: AudioContext, out: AudioNode, wad: Wad, workletUrl: string): Promise<Synth> {
  if (wad.findLumpIndex('GENMIDI') >= 0) {
    try {
      const bank: GenMidi = parseGenMidi(wad.getLump('GENMIDI'));
      const synth = await within(connectFmSynth(ctx, out, workletUrl), START_LIMIT, 'the synth didn’t load');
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

  /** Everything ready to play, so that the first note isn't late. `workletUrl` is the FM synth's script, and `ctx` comes from a `ReadySound`. Rejects if the browser won't start it. */
  static async open(wad: Wad, workletUrl: string, ctx: AudioContext): Promise<ReplaySound> {
    try {
      const mix = ctx.createGain();
      const copy = ctx.createMediaStreamDestination();
      mix.connect(ctx.destination);
      mix.connect(copy);
      const speakers = new SoundPlayer(() => ctx, () => mix);
      speakers.load((sfx) => loadSound(wad, sfx));
      await within(speakers.unlock(), START_LIMIT, 'the browser didn’t start the sound');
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
