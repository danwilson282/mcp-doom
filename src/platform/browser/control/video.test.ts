import { describe, expect, it } from '@jest/globals';
import { recordingOf } from '../../../../test/helpers/runStoreContract';
import { pickFormat, VIDEO_BITS, VIDEO_HEIGHT, VIDEO_WIDTH, videoName } from './video';

describe('pickFormat', () => {
  it('an MP4 if the browser can make one that opens anywhere', () => {
    expect(pickFormat(() => true)).toEqual({ mimeType: expect.stringMatching(/^video\/mp4;codecs=avc1.*mp4a/), extension: 'mp4' });
  });

  it('or else a WebM', () => {
    expect(pickFormat((type) => type.startsWith('video/webm'))).toMatchObject({ extension: 'webm' });
    expect(pickFormat((type) => type === 'video/webm')).toEqual({ mimeType: 'video/webm', extension: 'webm' });
  });

  it('or nothing', () => {
    expect(pickFormat(() => false)).toBeNull();
  });
});

it('the file’s name says which attempt it was, in characters any disk allows', () => {
  expect(videoName(recordingOf(2, 5), 'mp4')).toBe('mcp-doom-MAP01-difficulty-3-attempt-2-died.mp4');
  const odd = { ...recordingOf(1, 5), state: 'playing' as const, start: { ...recordingOf(1, 5).start, map: '../A:B' } };
  expect(videoName(odd, 'webm')).toBe('mcp-doom-AB-difficulty-3-attempt-1-unfinished.webm');
});

it('the picture is 4:3, and three times the game’s: each of its columns is the same width', () => {
  expect([VIDEO_WIDTH, VIDEO_HEIGHT]).toEqual([960, 720]);
  expect(VIDEO_WIDTH % 320).toBe(0);
});

it('a minute is about 11 MB, if the browser does as it’s asked', () => {
  expect((VIDEO_BITS * 60) / 8 / 1e6).toBeCloseTo(11.25);
});
