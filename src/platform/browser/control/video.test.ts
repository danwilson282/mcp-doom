import { describe, expect, it } from '@jest/globals';
import { recordingOf } from '../../../../test/helpers/runStoreContract';
import { pickFormat, VIDEO_HEIGHT, VIDEO_WIDTH, videoName } from './video';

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

it('the picture is 4:3, and every pixel of the game’s is the same size in it', () => {
  expect(VIDEO_WIDTH / VIDEO_HEIGHT).toBe(4 / 3);
  expect([VIDEO_WIDTH % 320, VIDEO_HEIGHT % 200]).toEqual([0, 0]);
});
