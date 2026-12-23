// The band: turns note events into sound, with waves instead of recordings.
// It stands in for the synthesiser chip on a 1993 sound card (Lesson 56
// builds something closer to the real one).
//
// Each channel's notes go through a strip of its own, like a mixing desk's:
//
//   note (wave → envelope) ─┐
//   note (wave → envelope) ─┴→ soften → volume → left/right → the lot
import { type MusicEvent, PERCUSSION } from '../../core/audio';
import type { Synth } from './sequencer';

/** What we use of an AudioContext. */
export type MusicOutput = Pick<
  BaseAudioContext,
  'currentTime' | 'sampleRate' | 'createGain' | 'createStereoPanner' | 'createBiquadFilter' | 'createOscillator' | 'createConstantSource' | 'createBuffer' | 'createBufferSource'
>;

/** Turned down, so that a full band doesn't distort, and the sound effects stand out. */
const VOLUME = 0.18;

/** A kind of sound. Times are in seconds. */
interface Timbre {
  readonly wave: OscillatorType;
  /** Compared with the rest: a square or sawtooth sounds louder than a triangle or sine of the same height. */
  readonly level: number;
  /** From silence to its loudest. */
  readonly attack: number;
  /** How quickly it settles to `sustain`. */
  readonly decay: number;
  /** How loud it stays while the note's held, from 0 to 1: a piano dies away, an organ doesn't. */
  readonly sustain: number;
  /** How quickly it fades once let go. */
  readonly release: number;
}
const timbre = (wave: OscillatorType, level: number, attack: number, decay: number, sustain: number, release: number): Timbre => ({ wave, level, attack, decay, sustain, release });

/** One for each family of 8 in General MIDI's list of 128 instruments. */
const FAMILIES: readonly Timbre[] = [
  timbre('triangle', 1, 0.005, 0.5, 0.1, 0.1), // pianos
  timbre('sine', 1, 0.002, 0.3, 0, 0.2), // bells
  timbre('square', 0.35, 0.01, 0.1, 0.9, 0.04), // organs
  timbre('triangle', 1, 0.005, 0.4, 0.1, 0.08), // guitars (but see DISTORTED)
  timbre('triangle', 1.3, 0.005, 0.4, 0.4, 0.05), // basses
  timbre('sawtooth', 0.4, 0.08, 0.3, 0.8, 0.15), // strings
  timbre('sawtooth', 0.35, 0.1, 0.3, 0.8, 0.2), // a whole section, or a choir
  timbre('sawtooth', 0.5, 0.03, 0.2, 0.7, 0.07), // brass
  timbre('square', 0.35, 0.03, 0.2, 0.8, 0.06), // reeds
  timbre('sine', 0.9, 0.04, 0.2, 0.8, 0.07), // pipes
  timbre('sawtooth', 0.4, 0.01, 0.2, 0.7, 0.08), // synth leads
  timbre('triangle', 0.8, 0.25, 0.5, 0.8, 0.4), // synth pads
  timbre('triangle', 0.7, 0.1, 0.8, 0.5, 0.4), // synth effects
  timbre('triangle', 0.9, 0.005, 0.3, 0.1, 0.1), // plucked, from round the world
  timbre('sine', 1, 0.002, 0.15, 0, 0.1), // tuned drums
  timbre('triangle', 0.4, 0.05, 0.5, 0.3, 0.2), // sound effects
];
/** Instruments 29 and 30, overdriven and distorted guitar: half of the music in Freedoom. */
const DISTORTED = timbre('sawtooth', 0.5, 0.005, 0.5, 0.6, 0.06);

const timbreOf = (program: number): Timbre => (program === 29 || program === 30 ? DISTORTED : FAMILIES[program >> 3]!);

/**
 * A drum: a wave whose pitch falls (`from`, `to`), or noise with everything
 * below `above` hertz taken out, dying away over `length` seconds.
 */
type Drum = { readonly level: number; readonly length: number } & ({ readonly from: number; readonly to: number } | { readonly above: number });

const KICK: Drum = { level: 2.2, length: 0.3, from: 150, to: 45 };
const SNARE: Drum = { level: 0.9, length: 0.18, above: 1200 };
const HAT: Drum = { level: 0.35, length: 0.06, above: 7000 };
const OPEN_HAT: Drum = { level: 0.35, length: 0.35, above: 7000 };
const CYMBAL: Drum = { level: 0.45, length: 1.2, above: 4000 };
const TICK: Drum = { level: 0.4, length: 0.05, above: 2500 };
const tom = (from: number): Drum => ({ level: 1.5, length: 0.35, from, to: from / 2 });
/** By note, from General MIDI's drum list. Any other is a tick. */
const DRUMS: Readonly<Record<number, Drum>> = {
  35: KICK, 36: KICK,
  37: TICK, 38: SNARE, 39: SNARE, 40: SNARE,
  41: tom(130), 43: tom(155), 45: tom(185), 47: tom(220), 48: tom(260), 50: tom(310),
  42: HAT, 44: HAT, 46: OPEN_HAT,
  49: CYMBAL, 51: OPEN_HAT, 52: CYMBAL, 53: OPEN_HAT, 55: CYMBAL, 57: CYMBAL, 59: OPEN_HAT,
};

/** A note's pitch in hertz: 440 for note 69, doubling every 12. */
export const noteFrequency = (note: number): number => 440 * 2 ** ((note - 69) / 12);

/** A knob from 0 to 127 as a loudness from 0 to 1. Squared, as ears judge it: halfway sounds about half as loud. */
const loudness = (value: number): number => (value / 127) ** 2;

/** A channel's settings, as MIDI starts them. */
const initialState = () => ({
  program: 0,
  volume: 100,
  expression: 127,
  pan: 64,
  sustain: false,
  bend: 8192,
  /** How far `bend` goes at most, in semitones. */
  bendRange: 2,
  /** Which setting controller 6 changes: 0 is the bend's range. In two halves. */
  setting: [127, 127] as [number, number],
});
type ChannelState = ReturnType<typeof initialState>;

/** The nodes a channel's notes go through. */
interface Strip {
  readonly input: BiquadFilterNode;
  readonly gain: GainNode;
  readonly pan: StereoPannerNode;
  /** Off pitch, in hundredths of a semitone: every note's `detune` listens to it. */
  readonly bend: ConstantSourceNode;
}

/** A note that hasn't been let go. */
interface Voice {
  readonly channel: number;
  readonly note: number;
  readonly source: OscillatorNode;
  readonly envelope: GainNode;
  readonly timbre: Timbre;
  readonly start: number;
  /** It has been let go, but the pedal's holding it. */
  held: boolean;
}

export class SimpleSynth implements Synth {
  private readonly out: GainNode;
  private readonly noise: AudioBuffer;
  private states: ChannelState[] = Array.from({ length: 16 }, initialState);
  /** Made when first needed. */
  private strips: (Strip | undefined)[] = [];
  private voices: Voice[] = [];

  constructor(
    private readonly ctx: MusicOutput,
    destination: AudioNode,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = VOLUME;
    this.out.connect(destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); // a second of it, for the drums
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  }

  play(event: MusicEvent, when: number): void {
    const { channel } = event;
    const state = this.states[channel]!;
    switch (event.type) {
      case 'on':
        if (channel === PERCUSSION) this.hit(DRUMS[event.note] ?? TICK, event.velocity, when);
        else this.start(channel, event.note, event.velocity, when);
        break;
      case 'off': {
        const voice = this.voices.find((v) => v.channel === channel && v.note === event.note && !v.held);
        if (!voice) break;
        if (state.sustain) voice.held = true;
        else this.release(voice, when);
        break;
      }
      case 'program':
        state.program = event.program;
        break;
      case 'bend':
        state.bend = event.value;
        this.strip(channel).bend.offset.setValueAtTime(cents(state), when);
        break;
      case 'controller':
        this.turn(channel, state, event.controller, event.value, when);
    }
  }

  silence(): void {
    for (const { source } of this.voices) source.stop();
    this.voices = [];
    // Notes that were let go are still fading, or haven't even started. Cut
    // off the strips they go through; the next note makes new ones.
    for (const strip of this.strips) {
      strip?.pan.disconnect();
      strip?.bend.stop();
    }
    this.strips = [];
  }

  reset(): void {
    this.states = this.states.map(initialState);
  }

  /** One of a channel's knobs. The ones we don't have (vibrato, reverb, chorus) do nothing. */
  private turn(channel: number, state: ChannelState, controller: number, value: number, when: number): void {
    switch (controller) {
      case 7:
      case 11:
        state[controller === 7 ? 'volume' : 'expression'] = value;
        this.strip(channel).gain.gain.setValueAtTime(level(state), when);
        break;
      case 10:
        state.pan = value;
        this.strip(channel).pan.pan.setValueAtTime(side(state), when);
        break;
      case 64:
        state.sustain = value >= 64;
        if (!state.sustain) for (const v of this.voices.filter((v) => v.channel === channel && v.held)) this.release(v, when);
        break;
      case 100:
      case 101:
        state.setting[controller - 100] = value;
        break;
      case 6:
        if (state.setting[0] !== 0 || state.setting[1] !== 0) break;
        state.bendRange = value;
        this.strip(channel).bend.offset.setValueAtTime(cents(state), when);
        break;
      case 120: // all sound off
      case 123: // all notes off
        for (const v of this.voices.filter((v) => v.channel === channel)) this.release(v, when);
        break;
      case 121: // reset: not the instrument, volume or pan
        this.turn(channel, state, 64, 0, when);
        this.turn(channel, state, 11, 127, when);
        state.bend = 8192;
        this.strip(channel).bend.offset.setValueAtTime(cents(state), when);
    }
  }

  private strip(channel: number): Strip {
    const made = this.strips[channel];
    if (made) return made;
    const { ctx } = this;
    const state = this.states[channel]!;
    const strip: Strip = { input: ctx.createBiquadFilter(), gain: ctx.createGain(), pan: ctx.createStereoPanner(), bend: ctx.createConstantSource() };
    strip.input.type = 'lowpass'; // bare waves are harsh: take the top off. Not off the drums, which are mostly top
    strip.input.frequency.value = channel === PERCUSSION ? ctx.sampleRate / 2 : 3000;
    strip.gain.gain.value = level(state);
    strip.pan.pan.value = side(state);
    strip.bend.offset.value = cents(state);
    strip.bend.start();
    strip.input.connect(strip.gain).connect(strip.pan).connect(this.out);
    this.strips[channel] = strip;
    return strip;
  }

  private start(channel: number, note: number, velocity: number, when: number): void {
    const strip = this.strip(channel);
    const timbre = timbreOf(this.states[channel]!.program);
    const source = this.ctx.createOscillator();
    source.type = timbre.wave;
    source.frequency.setValueAtTime(noteFrequency(note), when);
    strip.bend.connect(source.detune);
    source.onended = () => strip.bend.disconnect(source.detune); // or it might be kept for ever
    const envelope = this.ctx.createGain();
    const peak = loudness(velocity) * timbre.level;
    envelope.gain.setValueAtTime(0, when);
    envelope.gain.linearRampToValueAtTime(peak, when + timbre.attack);
    envelope.gain.setTargetAtTime(peak * timbre.sustain, when + timbre.attack, timbre.decay);
    source.connect(envelope).connect(strip.input);
    source.start(when);
    this.voices.push({ channel, note, source, envelope, timbre, start: when, held: false });
  }

  /** Lets a note go: it fades from however loud it is by then. */
  private release(voice: Voice, when: number): void {
    const { timbre, envelope, source } = voice;
    // Not before it's reached its loudest, or a very short note would be nothing but a click.
    const from = Math.max(when, voice.start + timbre.attack);
    envelope.gain.setTargetAtTime(0, from, timbre.release);
    source.stop(from + timbre.release * 6); // by then it's at a four-hundredth
    this.voices = this.voices.filter((v) => v !== voice);
  }

  /** Hits a drum, which rings for as long as it does, whatever the song says. */
  private hit(drum: Drum, velocity: number, when: number): void {
    const { ctx } = this;
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(loudness(velocity) * drum.level, when);
    envelope.gain.setTargetAtTime(0, when, drum.length / 5);
    envelope.connect(this.strip(PERCUSSION).input);
    let source: OscillatorNode | AudioBufferSourceNode;
    if ('above' in drum) {
      source = ctx.createBufferSource();
      source.buffer = this.noise;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.value = drum.above;
      source.connect(filter).connect(envelope);
    } else {
      source = ctx.createOscillator();
      source.frequency.setValueAtTime(drum.from, when);
      source.frequency.exponentialRampToValueAtTime(drum.to, when + drum.length / 3);
      source.connect(envelope);
    }
    source.start(when);
    source.stop(when + drum.length);
  }
}

const level = ({ volume, expression }: ChannelState): number => loudness(volume) * loudness(expression);
/** −1 left to 1 right. 64 is the middle, so there's one step more on the left. */
const side = ({ pan }: ChannelState): number => (pan < 64 ? (pan - 64) / 64 : (pan - 64) / 63);
const cents = ({ bend, bendRange }: ChannelState): number => ((bend - 8192) / 8192) * bendRange * 100;
