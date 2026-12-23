// The band: nine FM voices, playing a song's events on the WAD's
// instruments. What the original's sound library did to drive the chip: which
// voice, how loud, and at what pitch.
import type { GenMidi, Instrument } from '../../../core/audio/genmidi';
import { FIRST_DRUM } from '../../../core/audio/genmidi';
import { type MusicEvent, PERCUSSION } from '../../../core/audio/music';
import { FmVoice } from './fmVoice';
import { Lfo } from './operator';
import { VoicePool } from './voicePool';

const VOICES = 9;

/**
 * A volume from 0 to 127, as the chip's loudness: the quiet half is spread
 * out. Data ported from Chocolate Doom's i_oplmusic.c
 * (`volume_mapping_table`), Copyright (C) 1993-1996 Id Software, Inc.,
 * Copyright (C) 2005-2014 Simon Howard, GPL-2.0-or-later.
 */
const VOLUMES = [
  0, 1, 3, 5, 6, 8, 10, 11, 13, 14, 16, 17, 19, 20, 22, 23,
  25, 26, 27, 29, 30, 32, 33, 34, 36, 37, 39, 41, 43, 45, 47, 49,
  50, 52, 54, 55, 57, 59, 60, 61, 63, 64, 66, 67, 68, 69, 71, 72,
  73, 74, 75, 76, 77, 79, 80, 81, 82, 83, 84, 84, 85, 86, 87, 88,
  89, 90, 91, 92, 92, 93, 94, 95, 96, 96, 97, 98, 99, 99, 100, 101,
  101, 102, 103, 103, 104, 105, 105, 106, 107, 107, 108, 109, 109, 110, 110, 111,
  112, 112, 113, 113, 114, 114, 115, 115, 116, 117, 117, 118, 118, 119, 119, 120,
  120, 121, 121, 122, 122, 123, 123, 123, 124, 124, 125, 125, 126, 126, 127, 127,
];

/** How far to turn a carrier down, 0 to 63, for a note's volume on a channel. The instrument's own level is ignored, as in vanilla. */
export function carrierLevel(velocity: number, volume: number): number {
  return 63 - ((VOLUMES[velocity]! * 2 * (VOLUMES[volume]! + 1)) >> 9);
}

const newChannel = () => ({
  program: 0,
  volume: 100,
  /** 0 to 16383, 8192 for none. */
  bend: 8192,
  /** How far `bend` goes at most, in semitones. */
  bendRange: 2,
  /** Which setting controller 6 changes, in two halves: 0 and 0 is the bend's range. */
  setting: [127, 127] as [number, number],
});
type Channel = ReturnType<typeof newChannel>;

/** What a voice is playing, to change its loudness or pitch on the way. */
interface Part {
  readonly channel: number;
  readonly instrument: Instrument;
  readonly layer: 0 | 1;
  /** Semitones, before the channel's bend. */
  readonly note: number;
  readonly velocity: number;
}

export class Band {
  /** Who's playing what. */
  pool = new VoicePool(VOICES);
  private voices = Array.from({ length: VOICES }, () => new FmVoice());
  private parts: (Part | undefined)[] = [];
  private channels = Array.from({ length: 16 }, newChannel);
  private readonly lfo = new Lfo();

  constructor(private readonly bank: GenMidi) {}

  /** Does one event, now. */
  play(event: MusicEvent): void {
    const channel = this.channels[event.channel]!;
    switch (event.type) {
      case 'on':
        this.start(event.channel, event.note, event.velocity);
        break;
      case 'off':
        this.release(event.channel, event.note);
        break;
      case 'program': // for the notes to come
        channel.program = event.program;
        break;
      case 'bend':
        channel.bend = event.value;
        this.retune(event.channel);
        break;
      case 'controller':
        this.turn(event.channel, channel, event.controller, event.value);
    }
  }

  /** Cuts every note off. */
  silence(): void {
    this.pool = new VoicePool(VOICES);
    this.voices = this.voices.map(() => new FmVoice());
    this.parts = [];
  }

  /** Every channel as it was at first. */
  reset(): void {
    this.channels = this.channels.map(newChannel);
  }

  /** The next of the chip's samples: up to 4084 either way for each voice. */
  next(): number {
    this.lfo.tick();
    let sum = 0;
    for (const voice of this.voices) sum += voice.next(this.lfo);
    return sum;
  }

  /** One of a channel's knobs. Vanilla has volume and "all notes off"; the bend's range is ours, since Freedoom's songs need it. */
  private turn(number: number, channel: Channel, controller: number, value: number): void {
    switch (controller) {
      case 7:
        channel.volume = value;
        this.parts.forEach((part, voice) => part?.channel === number && this.setVolume(voice, part));
        break;
      case 100:
      case 101:
        channel.setting[controller - 100] = value;
        break;
      case 6:
        if (channel.setting[0] !== 0 || channel.setting[1] !== 0) break;
        channel.bendRange = value;
        this.retune(number);
        break;
      case 120:
      case 123:
        this.release(number);
        break;
      case 121: // reset
        channel.bend = 8192;
        this.retune(number);
    }
  }

  private start(channel: number, key: number, velocity: number): void {
    const drums = channel === PERCUSSION;
    const instrument = drums ? this.bank.percussion[key - FIRST_DRUM] : this.bank.instruments[this.channels[channel]!.program];
    if (!instrument) return;
    this.pool.start(channel, key, instrument.layered).forEach((voice, i) => {
      const layer = i ? 1 : 0;
      const settings = instrument.voices[layer];
      const part: Part = { channel, instrument, layer, velocity, note: noteFor(instrument, layer, drums ? 60 : key) };
      this.parts[voice] = part;
      this.voices[voice]!.start(settings, this.hertz(part));
      this.setVolume(voice, part);
    });
  }

  private release(channel: number, key?: number): void {
    for (const voice of this.pool.stop(channel, key)) {
      this.voices[voice]!.release();
      this.parts[voice] = undefined;
    }
  }

  private retune(channel: number): void {
    this.parts.forEach((part, voice) => part?.channel === channel && this.voices[voice]!.setHertz(this.hertz(part)));
  }

  private setVolume(voice: number, { instrument, layer, velocity, channel }: Part): void {
    const { additive, modulator } = instrument.voices[layer];
    const level = carrierLevel(velocity, this.channels[channel]!.volume);
    // A modulator's level is its sound, unless it's heard for itself.
    if (additive) this.voices[voice]!.setLevel(level, Math.max(level, modulator.level));
    else this.voices[voice]!.setLevel(level);
  }

  /** A part's pitch now. VANILLA QUIRK: an octave higher than written. The instruments know, and most are 12 semitones down. */
  private hertz({ note, channel }: Part): number {
    const { bend, bendRange } = this.channels[channel]!;
    return 440 * 2 ** ((note + 12 - 69 + ((bend - 8192) / 8192) * bendRange) / 12);
  }
}

/** The note a layer of an instrument plays for `key`. */
function noteFor(instrument: Instrument, layer: 0 | 1, key: number): number {
  let note = instrument.fixedNote ?? key + instrument.voices[layer].noteOffset;
  while (note < 0) note += 12;
  while (note > 95) note -= 12; // the chip can't go higher
  return note + (layer ? instrument.tuning : 0);
}
