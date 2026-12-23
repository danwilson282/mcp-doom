import { describe, expect, it, jest } from '@jest/globals';
import type { Song } from '../../core/audio';
import { MusicPlayer } from './music';

const TUNE: Song = { length: 1, events: [{ time: 0, channel: 0, type: 'on', note: 60, velocity: 100 }] };

function setup(songs: Record<string, Song>) {
  const calls: string[] = [];
  const sequencer = {
    playing: true,
    start: (_song: Song, looping: boolean) => void calls.push(looping ? 'loop' : 'once'),
    stop: () => void calls.push('stop'),
    pause: () => void calls.push('pause'),
    resume: () => void calls.push('resume'),
    pump: () => {},
  };
  const state = { ready: true };
  const player = new MusicPlayer(() => (state.ready ? sequencer : null));
  player.load((lump) => {
    if (lump === 'D_BAD') throw new Error('not music');
    return songs[lump] ?? null;
  });
  /** What the sequencer was told since last time. */
  const told = (): string[] => calls.splice(0);
  return { player, state, told };
}

describe('MusicPlayer', () => {
  const one = { lump: 'D_ONE', looping: true };

  it('starts a song when the game asks for another, and leaves one that’s on alone', () => {
    const { player, told } = setup({ D_ONE: TUNE, D_TWO: TUNE });
    player.follow(one, false);
    player.follow(one, false);
    expect([told(), player.song]).toEqual([['loop'], 'D_ONE']);
    player.follow({ lump: 'D_TWO', looping: false }, false);
    expect(told()).toEqual(['once']);
    player.follow(null, false);
    expect([told(), player.song]).toEqual([['stop'], null]);
  });

  it('while the page is locked it waits, then starts whatever’s wanted by then', () => {
    const { player, state, told } = setup({ D_ONE: TUNE, D_TWO: TUNE });
    state.ready = false;
    player.follow(one, false);
    expect(player.song).toBeNull();
    state.ready = true;
    player.follow({ lump: 'D_TWO', looping: true }, false);
    expect([told(), player.song]).toEqual([['loop'], 'D_TWO']);
  });

  it('stops for a pause, and a song asked for during one waits for its end', () => {
    const { player, told } = setup({ D_ONE: TUNE, D_TWO: TUNE });
    player.follow(one, false);
    player.follow(one, true);
    player.follow(one, true);
    player.follow(one, false);
    expect(told()).toEqual(['loop', 'pause', 'resume']);
    const two = { lump: 'D_TWO', looping: true };
    player.follow(two, true);
    expect(told()).toEqual(['pause']);
    player.follow(two, false);
    expect(told()).toEqual(['resume', 'loop']);
  });

  it('a song that’s missing or broken is silence, not an error', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const { player, told } = setup({ D_ONE: TUNE });
    player.follow({ lump: 'D_NONE', looping: true }, false);
    player.follow({ lump: 'D_BAD', looping: true }, false);
    expect([told(), player.song]).toEqual([['stop', 'stop'], null]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('another WAD can have other instruments, so it’s connected again', () => {
    let connected = 0;
    const player = new MusicPlayer(() => {
      connected++;
      return null;
    });
    player.follow(one, false);
    player.load(() => TUNE);
    player.follow(one, false);
    expect(connected).toBe(2);
  });

  it('another WAD has its own songs, even under the same name', () => {
    const { player, told } = setup({ D_ONE: TUNE });
    player.follow(one, false);
    player.load(() => TUNE);
    expect(player.song).toBeNull();
    player.follow(one, false);
    expect(told()).toEqual(['loop', 'stop', 'loop']);
  });
});
