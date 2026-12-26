import { describe, expect, it } from '@jest/globals';
import { within } from './within';

describe('within', () => {
  it('passes on an answer that comes in time, good or bad', async () => {
    expect(await within(Promise.resolve(5), 1000, 'too slow')).toBe(5);
    await expect(within(Promise.reject(new Error('no')), 1000, 'too slow')).rejects.toThrow('no');
  });

  it('gives up on one that never comes', async () => {
    await expect(within(new Promise(() => {}), 5, 'too slow')).rejects.toThrow('too slow');
  });
});
