// Reading a sound out of the WAD. Our `getsfx` (i_sound.c). The format is
// named after DMX, the sound library the original bought in.
import { BinaryReader } from '../wad/BinaryReader';
import type { Wad } from '../wad/Wad';
import type { SfxName } from './sounds';

/** The only kind of sound lump there is with samples in it. */
const FORMAT = 3;
/** Header: format, rate (2 bytes each) and how many samples (4). */
const HEADER = 8;
/** Bytes at each end that aren't part of the sound: copies of its first and last samples, room for the sound library to overrun into. */
const PADDING = 16;

/** A sound, ready to play. */
export interface DmxSound {
  /** Samples a second: 11025 for most. */
  readonly rate: number;
  /** One byte each: 128 is silence, 0 and 255 the loudest either way. */
  readonly samples: Uint8Array;
}

/** Decodes a sound lump. Throws if it isn't one. */
export function decodeDmx(lump: Uint8Array<ArrayBuffer>): DmxSound {
  const r = new BinaryReader(lump.buffer, lump.byteOffset, lump.byteLength);
  const format = r.u16();
  if (format !== FORMAT) throw new Error(`sound: format ${format}, not ${FORMAT}`);
  const rate = r.u16();
  const count = r.u32();
  if (count < 2 * PADDING || HEADER + count > lump.length) throw new Error(`sound: ${count} samples don't fit in a ${lump.length}-byte lump`);
  return { rate, samples: lump.subarray(HEADER + PADDING, HEADER + count - PADDING) };
}

/**
 * The WAD's sound called `sfx`: lump DSPISTOL for `pistol`. Null if it has
 * none. (Vanilla plays the pistol for a sound it can't find.)
 */
export function loadSound(wad: Wad, sfx: SfxName): DmxSound | null {
  const lump = `DS${sfx.toUpperCase()}`;
  return wad.findLumpIndex(lump) >= 0 ? decodeDmx(wad.getLump(lump)) : null;
}
