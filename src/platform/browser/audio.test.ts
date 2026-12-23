import { describe, expect, it } from '@jest/globals';
import type { DmxSound } from '../../core/audio';
import { type AudioOutput, SoundPlayer } from './audio';

/** A stand-in for the browser's AudioContext, which writes down what's played on it. */
function fakeContext(refuses = false) {
  const played: { rate: number; samples: number[] }[] = [];
  const ctx = {
    state: 'suspended',
    destination: {},
    resume: async () => {
      if (!refuses) ctx.state = 'running';
    },
    createGain: () => ({ gain: { value: 1 }, connect: () => {} }),
    createBuffer: (_channels: number, length: number, rate: number) => {
      if (rate < 3000) throw new RangeError('sample rate');
      const data = new Float32Array(length);
      return { rate, data, getChannelData: () => data };
    },
    createBufferSource: () => {
      const node = {
        buffer: null as { rate: number; data: Float32Array } | null,
        connect: () => {},
        start: () => played.push({ rate: node.buffer!.rate, samples: [...node.buffer!.data] }),
      };
      return node;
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
    return { player, played, made: () => made, loads: () => loads };
  }

  it('is locked, and makes no audio context, until the player does something', async () => {
    const { player, played, made } = setup();
    expect([player.state, player.play('pistol'), made()]).toEqual(['locked', false, 0]);
    await player.unlock();
    expect([player.state, player.play('pistol'), made()]).toEqual(['running', true, 1]);
    expect(played).toHaveLength(1); // the one from before isn't saved up
    await player.unlock();
    expect(made()).toBe(1);
  });

  it('turns bytes into −1 to 1, at the sound’s own rate, and decodes each only once', async () => {
    const { player, played, loads } = setup();
    await player.unlock();
    player.play('pistol');
    player.play('pistol');
    expect(played).toEqual(Array(2).fill({ rate: 11025, samples: [-1, 0, 0.5] }));
    expect(loads()).toBe(1);
  });

  it('a sound that’s missing, broken or at a rate the browser won’t take is silence, not an error', async () => {
    const { player, played } = setup();
    await player.unlock();
    expect([player.play('oof'), player.play('bfg'), player.play('shotgn')]).toEqual([false, false, false]);
    expect(played).toEqual([]);
  });

  it('stays locked if the browser still says no', async () => {
    const { player } = setup(true);
    await player.unlock();
    expect([player.state, player.play('pistol')]).toEqual(['locked', false]);
  });

  it('another WAD brings its own sounds', async () => {
    const { player, played } = setup();
    await player.unlock();
    player.play('pistol');
    player.load(() => ({ rate: 22050, samples: Uint8Array.of(128) }));
    player.play('pistol');
    expect(played.map(({ rate }) => rate)).toEqual([11025, 22050]);
  });
});
