// The WAD's instruments: lump GENMIDI, 175 recipes for the sound chip on a
// 1993 sound card (Yamaha's OPL2). Vanilla hands the lump to its sound
// library, whose source was never released, so this is written from the
// format's spec. Making sound from them is the platform's job.
import { BinaryReader } from '../wad/BinaryReader';

const MAGIC = '#OPL_II#';
const MELODIC = 128;
const PERCUSSIVE = 47;
const INSTRUMENT_SIZE = 36;
const NAME_SIZE = 32;

const FIXED_PITCH = 1;
const DOUBLE_VOICE = 4;

/** The note that plays the first percussion instrument. The rest follow. */
export const FIRST_DRUM = 35;

/** One wave of a voice. Everything is as the chip counts it: rates go from 0 (never) to 15 (at once). */
export interface OperatorSettings {
  /** Wobble the loudness. */
  readonly tremolo: boolean;
  /** Wobble the pitch. */
  readonly vibrato: boolean;
  /** Stay at the sustain level while the key's down, instead of fading on. */
  readonly holds: boolean;
  /** High notes go through their envelope quicker. */
  readonly scaleRates: boolean;
  /** Its pitch, as a multiple of the note's. 0 is a half. */
  readonly multiple: number;
  readonly attack: number;
  readonly decay: number;
  /** How far below its loudest it settles, in steps of 3 dB. */
  readonly sustain: number;
  readonly release: number;
  /** Its shape, 0 to 7. */
  readonly wave: number;
  /** High notes are quieter: 0 not at all, then by 3, 1.5 or 6 dB an octave. */
  readonly scaleLevel: number;
  /** How far it's turned *down*, in steps of ¾ dB, 0 to 63. */
  readonly level: number;
}

/** Two waves: the modulator pushes the carrier, which is what you hear. */
export interface VoiceSettings {
  readonly modulator: OperatorSettings;
  readonly carrier: OperatorSettings;
  /** How much the modulator pushes itself, 0 to 7. */
  readonly feedback: number;
  /** Add the two together instead. */
  readonly additive: boolean;
  /** Semitones to move each note by. */
  readonly noteOffset: number;
}

export interface Instrument {
  readonly name: string;
  /** The note it always plays, or null for the one it's asked for. Drums have one. */
  readonly fixedNote: number | null;
  /** Whether each note plays both voices, or only the first. */
  readonly layered: boolean;
  /** Semitones to move the second voice by: a little out of tune with the first, they sound like more than one player. */
  readonly tuning: number;
  readonly voices: readonly [VoiceSettings, VoiceSettings];
}

export interface GenMidi {
  /** By General MIDI's numbers, 0 to 127. */
  readonly instruments: readonly Instrument[];
  /** The drums, by note, from `FIRST_DRUM`. */
  readonly percussion: readonly Instrument[];
}

/** Reads a GENMIDI lump. Throws if it isn't one, or is cut short. */
export function parseGenMidi(lump: Uint8Array<ArrayBuffer>): GenMidi {
  const r = new BinaryReader(lump.buffer, lump.byteOffset, lump.length);
  if (lump.length < MAGIC.length || r.name8() !== MAGIC) throw new Error('not a GENMIDI lump');
  const count = MELODIC + PERCUSSIVE;
  const recipes = r.slice(count * INSTRUMENT_SIZE);
  const names = r.slice(count * NAME_SIZE); // all together, after the recipes
  const all = Array.from({ length: count }, () => readInstrument(recipes, readName(names)));
  return { instruments: all.slice(0, MELODIC), percussion: all.slice(MELODIC) };
}

function readName(r: BinaryReader): string {
  const bytes = Array.from({ length: NAME_SIZE }, () => r.u8());
  const end = bytes.indexOf(0);
  return String.fromCharCode(...(end < 0 ? bytes : bytes.slice(0, end)));
}

function readInstrument(r: BinaryReader, name: string): Instrument {
  const flags = r.u16();
  const tuning = (r.u8() - 128) / 64;
  const note = r.u8();
  return {
    name,
    fixedNote: flags & FIXED_PITCH ? note : null,
    layered: (flags & DOUBLE_VOICE) !== 0,
    tuning,
    voices: [readVoice(r), readVoice(r)],
  };
}

function readVoice(r: BinaryReader): VoiceSettings {
  const modulator = readOperator(r);
  const connection = r.u8();
  const carrier = readOperator(r);
  r.u8(); // unused
  return { modulator, carrier, feedback: (connection >> 1) & 7, additive: (connection & 1) !== 0, noteOffset: r.i16() };
}

/** Six bytes, five of them laid out as the chip's own registers. */
function readOperator(r: BinaryReader): OperatorSettings {
  const kind = r.u8(); // register 0x20
  const attackDecay = r.u8(); // 0x60
  const sustainRelease = r.u8(); // 0x80
  const wave = r.u8(); // 0xE0
  const scale = r.u8(); // 0x40, its top 2 bits
  const level = r.u8(); // 0x40, the rest
  return {
    tremolo: (kind & 0x80) !== 0,
    vibrato: (kind & 0x40) !== 0,
    holds: (kind & 0x20) !== 0,
    scaleRates: (kind & 0x10) !== 0,
    multiple: kind & 15,
    attack: attackDecay >> 4,
    decay: attackDecay & 15,
    sustain: sustainRelease >> 4,
    release: sustainRelease & 15,
    wave: wave & 7,
    scaleLevel: scale >> 6,
    level: level & 63,
  };
}
