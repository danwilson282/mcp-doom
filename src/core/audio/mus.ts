// Reading MUS, the original's own music format: MIDI's ideas in fewer bytes.
// Vanilla hands the lump to its sound library (`I_RegisterSong`), whose
// source was never released, so this is written from the format's spec.
import { BinaryReader } from '../wad/BinaryReader';
import { type MusicAction, type MusicEvent, PERCUSSION, type Song } from './music';

const MAGIC = 0x1a53554d; // "MUS" and an end-of-file character, little-endian
/** Waits are counted in these: 140 a second, 4 to a game tic. */
const TICKS_PER_SECOND = 140;
/** MUS keeps its drums on the last channel; MIDI on the tenth. */
const MUS_PERCUSSION = 15;

/** MUS's controllers 1 to 9, as MIDI numbers them: bank, vibrato, volume, pan, expression, reverb, chorus, sustain, soft. */
const CONTROLLERS = [0, 0, 1, 7, 10, 11, 91, 93, 64, 67];
/** Its system events 10 to 14: all sound off, all notes off, mono, poly, reset. MIDI has them as controllers. */
const SYSTEM = [120, 123, 126, 127, 121];

export function isMus(lump: Uint8Array<ArrayBuffer>): boolean {
  return lump.length >= 4 && new BinaryReader(lump.buffer, lump.byteOffset, lump.length).u32() === MAGIC;
}

/** Percussion to MIDI's channel, and the ones from there up move along to make room. */
function midiChannel(channel: number): number {
  if (channel === MUS_PERCUSSION) return PERCUSSION;
  return channel < PERCUSSION ? channel : channel + 1;
}

/**
 * Reads a MUS lump. Throws if it isn't one, or is cut short.
 *
 * Each event is a byte (`last` in the top bit, then 3 bits of type and 4 of
 * channel) and up to two of data. A wait follows only the *last* event of
 * each moment, so a chord needs one, not one a note.
 */
export function parseMus(lump: Uint8Array<ArrayBuffer>): Song {
  if (!isMus(lump)) throw new Error('not a MUS lump');
  const r = new BinaryReader(lump.buffer, lump.byteOffset, lump.length);
  r.seek(6); // past the magic, and the score's length, which its end event makes unnecessary
  r.seek(r.u16()); // past the list of instruments to have ready, which is for sound cards that load them

  const events: MusicEvent[] = [];
  const velocities = Array<number>(16).fill(127);
  let ticks = 0;
  for (;;) {
    const byte = r.u8();
    const type = (byte >> 4) & 7;
    const channel = byte & 15;
    if (type === 6) return { events, length: ticks / TICKS_PER_SECOND }; // score end
    const action = readAction(r, type, channel, velocities);
    if (action) events.push({ time: ticks / TICKS_PER_SECOND, channel: midiChannel(channel), ...action });
    if (byte & 0x80) ticks += readWait(r);
  }
}

/** One event's data, or null for the types that do nothing. `velocities` is each channel's last volume. */
function readAction(r: BinaryReader, type: number, channel: number, velocities: number[]): MusicAction | null {
  switch (type) {
    case 0:
      return { type: 'off', note: r.u8() & 127 };
    case 1: {
      const byte = r.u8();
      if (byte & 0x80) velocities[channel] = r.u8() & 127; // else as loud as the channel's last
      return { type: 'on', note: byte & 127, velocity: velocities[channel]! };
    }
    case 2:
      return { type: 'bend', value: r.u8() * 64 }; // 128 is the middle; MIDI's is 8192
    case 3: {
      const controller = SYSTEM[r.u8() - 10];
      return controller === undefined ? null : { type: 'controller', controller, value: 0 };
    }
    case 4: {
      const number = r.u8();
      const value = r.u8() & 127;
      if (number === 0) return { type: 'program', program: value };
      const controller = CONTROLLERS[number];
      return controller === undefined ? null : { type: 'controller', controller, value };
    }
    case 5: // end of a bar: only for whoever wrote it
      return null;
    default: // 7: unused, with one byte of data
      r.u8();
      return null;
  }
}

/** A number in as few bytes as it needs: 7 bits in each, the big end first, the top bit set on all but the last. */
function readWait(r: BinaryReader): number {
  let ticks = 0;
  let byte: number;
  do {
    byte = r.u8();
    ticks = ticks * 128 + (byte & 127);
  } while (byte & 0x80);
  return ticks;
}
