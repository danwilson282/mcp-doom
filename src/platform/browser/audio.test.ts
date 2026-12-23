import { describe, expect, it } from '@jest/globals';
import type { DmxSound, SfxName } from '../../core/audio';
import { type AudioOutput, SoundPlayer } from './audio';

/** One sound played on the stand-in: what it was, and how it's playing now. */
interface Played {
  rate: number;
  samples: number[];
  stopped: boolean;
  gain: { value: number };
  pan: { value: number };
  /** The browser says it's over. */
  end: () => void;
}

/** A stand-in for the browser's AudioContext, which writes down what's played on it. */
function fakeContext(refuses = false) {
  const played: Played[] = [];
  /** A node that remembers what it's connected to, so a source can find its gain and pan. */
  const node = <T extends object>(props: T) => {
    const self = { ...props, to: null as object | null, connect: (to: object) => ((self.to = to), to) };
    return self;
  };
  const ctx = {
    state: 'suspended',
    destination: {},
    resume: async () => {
      if (!refuses) ctx.state = 'running';
    },
    createGain: () => node({ gain: { value: 1 } }),
    createStereoPanner: () => node({ pan: { value: 0 } }),
    createBuffer: (_channels: number, length: number, rate: number) => {
      if (rate < 3000) throw new RangeError('sample rate');
      const data = new Float32Array(length);
      return { rate, data, getChannelData: () => data };
    },
    createBufferSource: () => {
      const source = node({
        buffer: null as { rate: number; data: Float32Array } | null,
        onended: null as (() => void) | null,
        stop: () => {
          sound.stopped = true;
        },
        start: () => {
          const gain = source.to as ReturnType<typeof ctx.createGain>;
          const panner = gain.to as ReturnType<typeof ctx.createStereoPanner>;
          Object.assign(sound, { rate: source.buffer!.rate, samples: [...source.buffer!.data], gain: gain.gain, pan: panner.pan });
          played.push(sound);
        },
      });
      const sound: Played = { rate: 0, samples: [], stopped: false, gain: { value: 0 }, pan: { value: 0 }, end: () => source.onended?.() };
      return source;
    },
  };
  // Only the parts SoundPlayer uses, so not a real one.
  return { ctx: ctx as unknown as AudioOutput, played };
}

const SOUNDS: Record<string, DmxSound> = {
  pistol: { rate: 11025, samples: Uint8Array.of(0, 128, 192) },
  shotgn: { rate: 1, samples: Uint8Array.of(1) },
};

describe('SoundPlayer (I_StartSound)', () => {
  function setup(refuses = false) {
    const { ctx, played } = fakeContext(refuses);
    let made = 0;
    let loads = 0;
    const player = new SoundPlayer(() => (made++, ctx));
    player.load((sfx) => {
      loads++;
      if (sfx === 'bfg') throw new Error('a bad lump');
      return SOUNDS[sfx] ?? null;
    });
    /** Plays a sound on channel 0, at full volume in the middle. */
    const play = (sfx: SfxName): boolean => player.start(0, sfx, 127, 128);
    return { player, play, played, made: () => made, loads: () => loads };
  }

  it('is locked, and makes no audio context, until the player does something', async () => {
    const { player, play, played, made } = setup();
    expect([player.state, play('pistol'), made()]).toEqual(['locked', false, 0]);
    await player.unlock();
    expect([player.state, play('pistol'), made()]).toEqual(['running', true, 1]);
    expect(played).toHaveLength(1); // the one from before isn't saved up
    await player.unlock();
    expect(made()).toBe(1);
  });

  it('turns bytes into −1 to 1, at the sound’s own rate, and decodes each only once', async () => {
    const { player, play, played, loads } = setup();
    await player.unlock();
    play('pistol');
    play('pistol');
    expect(played.map(({ rate, samples }) => ({ rate, samples }))).toEqual(Array(2).fill({ rate: 11025, samples: [-1, 0, 0.5] }));
    expect(loads()).toBe(1);
  });

  it('a sound that’s missing, broken or at a rate the browser won’t take is silence, not an error', async () => {
    const { player, play, played } = setup();
    await player.unlock();
    expect([play('oof'), play('bfg'), play('shotgn')]).toEqual([false, false, false]);
    expect(played).toEqual([]);
  });

  it('stays locked if the browser still says no', async () => {
    const { player, play } = setup(true);
    await player.unlock();
    expect([player.state, play('pistol')]).toEqual(['locked', false]);
  });

  it('another WAD brings its own sounds', async () => {
    const { player, play, played } = setup();
    await player.unlock();
    play('pistol');
    player.load(() => ({ rate: 22050, samples: Uint8Array.of(128) }));
    play('pistol');
    expect(played.map(({ rate }) => rate)).toEqual([11025, 22050]);
  });

  it('volume is a fraction of full, and separation a place between the speakers', async () => {
    const { player, played } = setup();
    await player.unlock();
    player.start(0, 'pistol', 127, 128);
    player.start(1, 'pistol', 63, 32);
    player.start(2, 'pistol', 1, 224);
    expect(played.map(({ gain, pan }) => [gain.value, pan.value])).toEqual([[1, 0], [63 / 127, -0.75], [1 / 127, 0.75]]);
    player.update(1, 127, 256);
    expect([played[1]!.gain.value, played[1]!.pan.value]).toEqual([1, 1]);
    player.update(5, 127, 128); // nothing there
  });

  it('knows when a sound is over, and can cut one off', async () => {
    const { player, play, played } = setup();
    await player.unlock();
    expect(player.isPlaying(0)).toBe(false);
    play('pistol');
    expect([player.isPlaying(0), player.isPlaying(1)]).toEqual([true, false]);
    played[0]!.end();
    expect(player.isPlaying(0)).toBe(false);
    play('pistol');
    player.stop(0);
    expect([player.isPlaying(0), played[1]!.stopped]).toEqual([false, true]);
    play('pistol');
    played[1]!.end(); // the cut-off one's news comes late
    expect(player.isPlaying(0)).toBe(true);
  });
});
