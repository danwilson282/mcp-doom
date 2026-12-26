import { describe, expect, it } from '@jest/globals';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { Game } from '../../../core/game';
import { Wad } from '../../../core/wad';
import { ReadySound, ReplaySound } from './sound';

/** A pistol shot: a DMX header, then the samples, with 16 of padding at each end. */
function pistol(): Uint8Array {
  const samples = 40;
  const data = new Uint8Array(8 + samples).fill(200);
  const view = new DataView(data.buffer);
  view.setUint16(0, 3, true);
  view.setUint16(2, 11025, true);
  view.setUint32(4, samples, true);
  return data;
}

/** A stand-in for the browser's AudioContext, which knows what's connected to what. */
function fakeContext({ broken = false } = {}) {
  const log: string[] = [];
  interface Node { name: string; to: Node[] }
  const node = <T extends object>(name: string, props: T) => {
    const self = { name, to: [] as Node[], connect: (to: Node) => (self.to.push(to), to), ...props };
    return self;
  };
  const gains: Node[] = [];
  const ctx = {
    state: 'suspended',
    sampleRate: 100,
    currentTime: 0,
    destination: node('speakers', {}),
    resume: async () => {
      if (broken) throw new Error('no speakers');
      ctx.state = 'running';
      log.push('resume');
    },
    suspend: async () => void log.push('suspend'),
    close: async () => void log.push('close'),
    createGain: () => {
      const gain = node('gain', { gain: { value: 1 } });
      gains.push(gain);
      return gain;
    },
    createMediaStreamDestination: () => node('film', { stream: 'the stream' }),
    createStereoPanner: () => node('panner', { pan: { value: 0 } }),
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
    createBufferSource: () => node('source', { start: () => void log.push('sound'), stop: () => {} }),
  };
  // Only the parts we use, so not a real one.
  return { ctx: ctx as unknown as AudioContext, log, mix: () => gains[0]! };
}

const WAD = Wad.fromBuffer(buildWad([{ name: 'DSPISTOL', data: pistol() }]));
const shot = (): Game => {
  const game = new Game();
  game.sounds.push({ sfx: 'pistol', origin: null });
  return game;
};

describe('ReplaySound', () => {
  it('mixes everything, for the speakers and for the film', async () => {
    const { ctx, mix } = fakeContext();
    const sound = await ReplaySound.open(WAD, '', ctx);
    expect(mix().to.map(({ name }) => name)).toEqual(['speakers', 'film']);
    expect(sound.stream).toBe('the stream');
  });

  it('plays what a tic asked for, once: not again while the last picture lingers', async () => {
    const { ctx, log } = fakeContext();
    const sound = await ReplaySound.open(WAD, '', ctx);
    const game = shot();
    sound.tick(game, true);
    sound.tick(game, false);
    sound.tick(game, false);
    expect(log.filter((word) => word === 'sound')).toHaveLength(1);
  });

  it('waits, carries on and stops with the audio clock', async () => {
    const { ctx, log } = fakeContext();
    const sound = await ReplaySound.open(WAD, '', ctx);
    sound.pause();
    sound.resume();
    sound.close();
    expect(log).toEqual(['resume', 'suspend', 'resume', 'close']);
  });

  it('leaves nothing open if it can’t start', async () => {
    const { ctx, log } = fakeContext({ broken: true });
    await expect(ReplaySound.open(WAD, '', ctx)).rejects.toThrow('no speakers');
    expect(log).toEqual(['close']);
  });
});

describe('ReadySound: started by a click, for a replay that may come much later', () => {
  it('there’s none until there’s been a click, and each can be taken once', () => {
    const made: string[] = [];
    const ready = new ReadySound(() => {
      made.push('new');
      return fakeContext().ctx;
    });
    expect(ready.take()).toBeNull();
    ready.click();
    ready.click(); // it has one already
    expect(made).toHaveLength(1);
    expect(ready.take()).not.toBeNull();
    expect(ready.take()).toBeNull();
    ready.click();
    expect(ready.take()).not.toBeNull();
  });

  it('a click tries again with one that didn’t start', () => {
    const { ctx, log } = fakeContext();
    ctx.resume = async () => void log.push('try');
    const ready = new ReadySound(() => ctx);
    ready.click();
    ready.click();
    expect(log).toEqual(['try', 'try']);
  });
});
