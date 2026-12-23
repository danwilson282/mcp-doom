import { describe, expect, it } from '@jest/globals';
import { VoicePool } from './voicePool';

/** Who's playing, in short: channel:key, with a + for a second layer. */
const playing = (pool: VoicePool): string => pool.notes.map((n) => `${n.channel}:${n.key}${n.layer ? '+' : ''}`).join(' ');

describe('VoicePool (Chocolate Doom’s voice lists)', () => {
  it('a layered note takes two voices, a plain one one', () => {
    const pool = new VoicePool(9);
    expect(pool.start(0, 60, true)).toEqual([0, 1]);
    expect(pool.start(1, 40, false)).toEqual([2]);
    expect(playing(pool)).toBe('0:60 0:60+ 1:40');
  });

  it('letting go frees every voice playing that key on that channel', () => {
    const pool = new VoicePool(9);
    pool.start(0, 60, true);
    pool.start(1, 60, false);
    expect(pool.stop(0, 60)).toEqual([0, 1]);
    expect(playing(pool)).toBe('1:60');
    expect(pool.stop(0, 60)).toEqual([]);
  });

  it('a freed voice goes to the back of the queue, so its note can fade before it’s needed again', () => {
    const pool = new VoicePool(3);
    pool.start(0, 1, false);
    pool.stop(0, 1);
    expect([pool.start(0, 2, false), pool.start(0, 3, false), pool.start(0, 4, false)]).toEqual([[1], [2], [0]]);
  });

  it('with none free, a second layer goes: its note is still heard', () => {
    const pool = new VoicePool(3);
    pool.start(2, 60, true);
    pool.start(1, 64, false);
    expect(pool.start(4, 67, false)).toEqual([1]);
    expect(playing(pool)).toBe('2:60 1:64 4:67');
  });

  it('VANILLA QUIRK: but not if a later note is on as high a channel: that goes, and the layer stays', () => {
    const pool = new VoicePool(3);
    pool.start(2, 60, true);
    pool.start(2, 64, false);
    pool.start(4, 67, false);
    expect(playing(pool)).toBe('2:60 2:60+ 4:67');
  });

  it('or the highest channel, the latest if there are several', () => {
    const pool = new VoicePool(3);
    pool.start(3, 1, false);
    pool.start(5, 2, false);
    pool.start(5, 3, false);
    pool.start(0, 4, false);
    expect(playing(pool)).toBe('3:1 5:2 0:4');
  });

  it('only one is given up for a new note, so its own second layer may have to do without', () => {
    const pool = new VoicePool(2);
    pool.start(0, 1, false);
    pool.start(1, 2, false);
    expect(pool.start(0, 3, true)).toHaveLength(1);
    expect(playing(pool)).toBe('0:1 0:3');
  });

  it('VANILLA QUIRK: drums count as the highest channel, so they’re given up first', () => {
    const pool = new VoicePool(2);
    pool.start(9, 36, false);
    pool.start(14, 60, false);
    pool.start(0, 64, false);
    expect(playing(pool)).toBe('14:60 0:64');
  });
});
