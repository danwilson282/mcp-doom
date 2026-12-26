// Films a replay: the picture and the sound go to the browser's own video
// recorder as they play. It works in real time, so a three-minute attempt
// takes three minutes. The original could only do the opposite: `-timedemo`
// (d_main.c) plays a demo as fast as the machine can go.
import type { Recording } from '../../../agent/recording';
import { SCREENWIDTH } from '../../../core/render/Framebuffer';
import { within } from './within';

/** How long a browser may take to finish a video, in milliseconds. It hands it over as it goes, so there's little left to do. */
const FINISH_LIMIT = 5000;

/**
 * The game's pixels were a fifth taller than wide: 320 by 200 filled a 4:3
 * screen. A video's are square, so each of the game's becomes 3 across and
 * 3.6 down: some rows are 3 and some are 4. Bigger is no sharper. It only
 * spreads the same bits over more of the same blocks.
 */
export const VIDEO_WIDTH = SCREENWIDTH * 3;
export const VIDEO_HEIGHT = (VIDEO_WIDTH * 3) / 4;
/** Bits a second to ask for: 11 MB a minute. Chrome does about that. Safari takes nearly twice as much. */
export const VIDEO_BITS = 1_500_000;
const AUDIO_BITS = 128_000;

export interface VideoFormat {
  readonly mimeType: string;
  readonly extension: 'mp4' | 'webm';
}

/** Best first. An MP4 of H.264 and AAC opens nearly anywhere. Not every browser can make one, but those that can't make a WebM. */
const FORMATS: readonly VideoFormat[] = [
  { mimeType: 'video/mp4;codecs=avc1.64002A,mp4a.40.2', extension: 'mp4' }, // level 4.2: enough for our size and speed
  { mimeType: 'video/mp4;codecs=avc1.42E02A,mp4a.40.2', extension: 'mp4' },
  { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
  { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
  { mimeType: 'video/webm', extension: 'webm' },
];

/** The best format this browser can make, or null. */
export const pickFormat = (supports: (mimeType: string) => boolean): VideoFormat | null => FORMATS.find(({ mimeType }) => supports(mimeType)) ?? null;

/** What to call the file. */
export function videoName({ start, attempt, state }: Recording, extension: string): string {
  const map = start.map.replace(/[^A-Za-z0-9]/g, ''); // it came from a file: it might be anything
  return `mcp-doom-${map}-difficulty-${start.skill + 1}-attempt-${attempt}-${state === 'playing' ? 'unfinished' : state}.${extension}`;
}

export class VideoRecorder {
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly recorder: MediaRecorder;
  private readonly chunks: Blob[] = [];
  private readonly stopped: Promise<void>;

  /** Films `source` and `sound`, from now. Throws if the browser won't. */
  constructor(
    private readonly source: HTMLCanvasElement,
    sound: MediaStream | null,
    { mimeType }: VideoFormat,
  ) {
    this.canvas.width = VIDEO_WIDTH;
    this.canvas.height = VIDEO_HEIGHT;
    this.ctx = this.canvas.getContext('2d', { alpha: false })!;
    this.ctx.imageSmoothingEnabled = false; // sharp blocks, not a blur
    this.draw();
    // With no frame rate given, it takes a frame each time we draw.
    const tracks = [...this.canvas.captureStream().getTracks(), ...(sound?.getAudioTracks() ?? [])];
    this.recorder = new MediaRecorder(new MediaStream(tracks), { mimeType, videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: AUDIO_BITS });
    this.recorder.ondataavailable = ({ data }) => void this.chunks.push(data);
    this.stopped = new Promise((resolve, reject) => {
      this.recorder.onstop = () => resolve();
      this.recorder.onerror = () => reject(new Error('the browser couldn’t make the video'));
    });
    this.stopped.catch(() => {}); // `finish` passes it on
    this.recorder.start(1000); // hand it over a second at a time
  }

  /** Call when the picture has changed. */
  draw(): void {
    this.ctx.drawImage(this.source, 0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);
  }

  pause(): void {
    if (this.recorder.state === 'recording') this.recorder.pause();
  }

  resume(): void {
    if (this.recorder.state === 'paused') this.recorder.resume();
  }

  /** The video. Rejects if the browser can't make one. */
  async finish(): Promise<Blob> {
    this.cancel();
    await within(this.stopped, FINISH_LIMIT, 'the browser never finished the video'); // Safari doesn't, if the sound has stopped
    return new Blob(this.chunks, { type: this.recorder.mimeType });
  }

  /** Stops filming. */
  cancel(): void {
    if (this.recorder.state !== 'inactive') this.recorder.stop();
  }
}
