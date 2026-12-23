// Reading standard MIDI files (.mid), which is what Freedoom's music lumps
// are. The engine never had this: its sound library took either format.
//
// MIDI is a big-endian format (its big end comes first), unlike everything
// else in a WAD, so its numbers are put together byte by byte here.
import { BinaryReader } from '../wad/BinaryReader';
import type { MusicAction, MusicEvent, Song } from './music';

const HEADER = 0x4d546864; // "MThd"
const TRACK = 0x4d54726b; // "MTrk"
/** Microseconds to a beat until the file says otherwise: 120 beats a minute. */
const DEFAULT_TEMPO = 500_000;

/** Something in a track, `tick` ticks from the start. */
type TrackEvent = { readonly tick: number } & (
  | { readonly channel: number; readonly action: MusicAction }
  /** The speed changes: microseconds to a beat, for every track. */
  | { readonly tempo: number }
  /** The track is over. */
  | { readonly end: true }
);

/** A number `bytes` long, big end first. */
function big(r: BinaryReader, bytes: number): number {
  let n = 0;
  for (let i = 0; i < bytes; i++) n = n * 256 + r.u8();
  return n;
}

/** A number in as few bytes as it needs: 7 bits in each, the top bit set on all but the last. */
function variable(r: BinaryReader): number {
  let n = 0;
  let byte: number;
  do {
    byte = r.u8();
    n = n * 128 + (byte & 127);
  } while (byte & 0x80);
  return n;
}

export function isMidi(lump: Uint8Array<ArrayBuffer>): boolean {
  return lump.length >= 4 && big(new BinaryReader(lump.buffer, lump.byteOffset, lump.length), 4) === HEADER;
}

/**
 * Reads a MIDI file. Throws if it isn't one, or is cut short.
 *
 * Its tracks (one an instrument, usually) all play at once, so they're
 * merged into one list. Its times are in ticks, a fraction of a beat, and
 * how long a beat lasts can change on the way.
 */
export function parseMidi(lump: Uint8Array<ArrayBuffer>): Song {
  if (!isMidi(lump)) throw new Error('not a MIDI file');
  const r = new BinaryReader(lump.buffer, lump.byteOffset, lump.length);
  r.seek(4);
  const header = r.slice(big(r, 4));
  big(header, 2); // the format: one track or several, which we can count
  const trackCount = big(header, 2);
  const division = big(header, 2);
  if (division & 0x8000) throw new Error('MIDI: timed in film frames, not beats');

  const all: TrackEvent[] = [];
  for (let found = 0; found < trackCount; ) {
    const kind = big(r, 4);
    const chunk = r.slice(big(r, 4));
    if (kind !== TRACK) continue; // something newer than us
    found++;
    readTrack(chunk, all);
  }
  all.sort((a, b) => a.tick - b.tick); // stable: at one moment, the tracks' order

  // Ticks to seconds, starting again from each change of tempo.
  const events: MusicEvent[] = [];
  let tempo = DEFAULT_TEMPO;
  let since = { tick: 0, time: 0 };
  let time = 0;
  for (const e of all) {
    time = since.time + ((e.tick - since.tick) * tempo) / (division * 1_000_000);
    if ('tempo' in e) {
      tempo = e.tempo;
      since = { tick: e.tick, time };
    } else if ('action' in e) events.push({ time, channel: e.channel, ...e.action });
  }
  return { events, length: time };
}

/** Adds a track's events to `out`. */
function readTrack(r: BinaryReader, out: TrackEvent[]): void {
  let tick = 0;
  let status = 0;
  while (r.remaining) {
    tick += variable(r);
    // "Running status": an event of the same kind as the last leaves out its
    // first byte. You can tell, because only that byte has its top bit set.
    let data = r.u8();
    const running = data < 0x80;
    if (!running) {
      if (data < 0xf0) status = data;
    } else if (!status) throw new Error('MIDI: an event with no kind');

    if (!running && data >= 0xf0) {
      // Not for a channel: a text, the tempo, or a message for one make of synth.
      const meta = data === 0xff ? r.u8() : -1;
      const body = r.slice(variable(r));
      if (meta === 0x51) out.push({ tick, tempo: big(body, 3) });
      if (meta === 0x2f) break;
      continue;
    }
    if (!running) data = r.u8();
    const kind = status >> 4;
    const second = kind === 0xc || kind === 0xd ? 0 : r.u8(); // these two have one byte of data
    const action = channelAction(kind, data, second);
    if (action) out.push({ tick, channel: status & 15, action });
  }
  out.push({ tick, end: true });
}

/** What a channel's event does, or null for the ones we don't play: how hard a key is being held down. */
function channelAction(kind: number, a: number, b: number): MusicAction | null {
  switch (kind) {
    case 0x8:
      return { type: 'off', note: a };
    case 0x9: // a note at volume 0 is a way to let go without a new first byte
      return b ? { type: 'on', note: a, velocity: b } : { type: 'off', note: a };
    case 0xb:
      return { type: 'controller', controller: a, value: b };
    case 0xc:
      return { type: 'program', program: a };
    case 0xe:
      return { type: 'bend', value: a + b * 128 };
    default:
      return null;
  }
}
