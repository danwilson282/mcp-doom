// Which sounds you hear, how loud and from which side. Our s_sound.c.
//
// Only sums and bookkeeping: a `SoundOutput`, which the platform provides,
// does the playing. Nothing here feeds back into the sim, so what's audible
// can never change what happens.
import { ANGLETOFINESHIFT } from '../math/angle';
import { FixedMul, FRACBITS, FRACUNIT } from '../math/fixed';
import { pointToAngle2 } from '../math/pointToAngle';
import { finesine } from '../math/tables';
import { SFX_PRIORITY, type SfxName, type SoundEvent, type SoundOrigin } from './sounds';

/** How many sounds can play at once (`numChannels`). Vanilla's setup program offered up to 8. */
export const NUM_CHANNELS = 8;
/** The loudest a sound can be (`S_MAX_VOLUME`). */
export const MAX_VOLUME = 127;
/** The middle, between 0 (left) and 255 (right) (`NORM_SEP`). */
export const NORM_SEP = 128;
/** Further than this, and a sound isn't heard. */
const S_CLIPPING_DIST = 1200 * FRACUNIT;
/** Nearer than this, and it's at full volume. */
const S_CLOSE_DIST = 160 * FRACUNIT;
/** The map units it fades over. */
const S_ATTENUATOR = (S_CLIPPING_DIST - S_CLOSE_DIST) >> FRACBITS;
/** How far from the middle a sound can go: not all the way, so the other ear still hears it a little. */
const S_STEREO_SWING = 96 * FRACUNIT;
/** The quietest a sound gets on a map 8. */
const MAP8_VOLUME = 15;

/** Whoever's ears these are: the player's body. */
export interface Listener extends SoundOrigin {
  /** Facing, BAM. */
  readonly angle: number;
}

/** How a sound should sound. */
export interface SoundParams {
  /** 0 to MAX_VOLUME. */
  readonly volume: number;
  /** 0 (left) to 255 (right). */
  readonly sep: number;
}

const CENTRED: SoundParams = { volume: MAX_VOLUME, sep: NORM_SEP };

/**
 * How a sound from `source` sounds to `listener`, or null if it's too far
 * away to hear. Our `S_AdjustSoundParams` (s_sound.c).
 *
 * The distance is the usual quick estimate, long side plus half the short.
 * The side is the sine of the angle between where you're facing and where it
 * is: 1 is hard left, -1 hard right, and 0 is ahead or behind, which sound
 * the same. Walls make no difference.
 *
 * VANILLA QUIRK: on any map 8 everything is heard, however far away. It was
 * meant for the first episode's boss, but map 8 of any game will do.
 *
 * VANILLA QUIRK: a sound dead ahead, or behind, is a hair to the right: 129.
 * The sine table has no exact 0, and ahead comes out as an angle of -1
 * (`0xffffffff - angle`).
 */
export function adjustSoundParams(listener: Listener, source: SoundOrigin, gamemap: number): SoundParams | null {
  const adx = Math.abs((listener.x - source.x) | 0);
  const ady = Math.abs((listener.y - source.y) | 0);
  let dist = (adx + ady - (Math.min(adx, ady) >> 1)) | 0;
  const map8 = gamemap === 8;
  if (!map8 && dist > S_CLIPPING_DIST) return null;

  // Angle of source to listener.
  let angle = pointToAngle2(listener.x, listener.y, source.x, source.y);
  if (angle > listener.angle) angle -= listener.angle;
  else angle = (angle + (0xffffffff - listener.angle)) >>> 0;
  const sep = NORM_SEP - (FixedMul(S_STEREO_SWING, finesine[angle >>> ANGLETOFINESHIFT]!) >> FRACBITS);

  if (dist < S_CLOSE_DIST) return { volume: MAX_VOLUME, sep };
  dist = Math.min(dist, S_CLIPPING_DIST);
  const quietest = map8 ? MAP8_VOLUME : 0;
  const volume = quietest + Math.trunc(((MAX_VOLUME - quietest) * ((S_CLIPPING_DIST - dist) >> FRACBITS)) / S_ATTENUATOR);
  return volume > 0 ? { volume, sep } : null;
}

/** Something that plays sounds, one on each channel. Our i_sound.c, which the platform writes. */
export interface SoundOutput {
  /** Starts a sound (`I_StartSound`). Returns false if it can't. */
  start(channel: number, sfx: SfxName, volume: number, sep: number): boolean;
  /** Changes how it sounds while it plays (`I_UpdateSoundParams`). */
  update(channel: number, volume: number, sep: number): void;
  /** Cuts it off (`I_StopSound`). */
  stop(channel: number): void;
  /** Whether it's still going (`I_SoundIsPlaying`). */
  isPlaying(channel: number): boolean;
}

/** What a channel is playing (`channel_t`). */
export interface Channel extends SoundParams {
  readonly sfx: SfxName;
  readonly origin: SoundOrigin | null;
}

/** What `hear` needs of a game. */
export interface Audible {
  readonly sounds: readonly SoundEvent[];
  readonly world: { readonly gamemap: number } | null;
  readonly player: { readonly mo: Listener } | null;
}

export class SoundChannels {
  private readonly channels: (Channel | null)[] = Array<Channel | null>(NUM_CHANNELS).fill(null);
  /** The level the sounds playing belong to. */
  private world: Audible['world'] = null;

  constructor(private readonly out: SoundOutput) {}

  /** What each channel is playing, or null for a free one. */
  get playing(): readonly (Channel | null)[] {
    return this.channels;
  }

  /**
   * Call after each of the game's tics: starts the sounds it asked for, and
   * brings the ones already playing up to date. Returns the ones started. A
   * new level cuts off the last one's (`S_Start`).
   */
  hear({ sounds, world, player }: Audible): SfxName[] {
    if (world !== this.world) this.stopAll();
    this.world = world;
    const listener = player?.mo ?? null;
    const gamemap = world?.gamemap ?? 0;
    const started = sounds.filter((event) => this.start(event, listener, gamemap)).map(({ sfx }) => sfx);
    this.update(listener, gamemap);
    return started;
  }

  /**
   * Plays a sound, if it can be heard and there's room. Returns whether it
   * did. Our `S_StartSound` (s_sound.c).
   *
   * Each origin makes one sound at a time, so whatever it was playing stops.
   * VANILLA QUIRK: no origin counts as one too: a pickup cuts off the last.
   */
  start({ sfx, origin }: SoundEvent, listener: Listener | null, gamemap: number): boolean {
    const params = heard(origin, listener, gamemap);
    if (!params) return false;
    this.stop(origin);
    const channel = this.getChannel(sfx);
    if (channel < 0) return false;
    if (!this.out.start(channel, sfx, params.volume, params.sep)) return false;
    this.channels[channel] = { sfx, origin, ...params };
    return true;
  }

  /**
   * Frees the channels whose sound has ended, and makes the rest sound right
   * from where their origins, and you, are now. Our `S_UpdateSounds`
   * (s_sound.c).
   *
   * It also stops the sound of a thing that's been removed, which vanilla
   * does as it removes it (`P_RemoveMobj`): the sim can't reach us from there.
   */
  update(listener: Listener | null, gamemap: number): void {
    this.channels.forEach((c, i) => {
      if (!c) return;
      if (!this.out.isPlaying(i)) {
        this.channels[i] = null;
        return;
      }
      if (!c.origin || c.origin === listener) return;
      const params = c.origin.removed ? null : heard(c.origin, listener, gamemap);
      if (!params) {
        this.stopChannel(i);
        return;
      }
      this.out.update(i, params.volume, params.sep);
      this.channels[i] = { ...c, ...params };
    });
  }

  /** Stops what `origin` is playing. Our `S_StopSound`. */
  private stop(origin: SoundOrigin | null): void {
    const channel = this.channels.findIndex((c) => c && c.origin === origin);
    if (channel >= 0) this.stopChannel(channel);
  }

  /** Silence. The start of `S_Start`: "kill all playing sounds at start of level (trust me - a good idea)". */
  stopAll(): void {
    this.channels.forEach((c, i) => c && this.stopChannel(i));
  }

  /**
   * A channel to play `sfx` on: a free one, or the first playing something
   * that matters no more than it does, which is cut off. -1 if everything
   * matters more. Our `S_getChannel`.
   */
  private getChannel(sfx: SfxName): number {
    const free = this.channels.indexOf(null);
    if (free >= 0) return free;
    const channel = this.channels.findIndex((c) => c && SFX_PRIORITY[c.sfx] >= SFX_PRIORITY[sfx]);
    if (channel >= 0) this.stopChannel(channel);
    return channel;
  }

  private stopChannel(channel: number): void {
    this.out.stop(channel);
    this.channels[channel] = null;
  }
}

/** How a sound from `origin` sounds: your own, and those from nowhere, are at full volume in the middle. */
function heard(origin: SoundOrigin | null, listener: Listener | null, gamemap: number): SoundParams | null {
  if (!origin || origin === listener) return CENTRED;
  if (!listener) return null; // nobody to hear it
  const params = adjustSoundParams(listener, origin, gamemap);
  if (params && origin.x === listener.x && origin.y === listener.y) return { ...params, sep: NORM_SEP };
  return params;
}
