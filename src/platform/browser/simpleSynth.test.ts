import { describe, expect, it } from '@jest/globals';
import type { MusicAction } from '../../core/audio';
import { type MusicOutput, noteFrequency, SimpleSynth } from './simpleSynth';

/** One change to a sound's setting: [what, value, when]. */
type Change = [string, number, number];

/** A stand-in for the browser's AudioContext: what's started and stopped, and every change it's told to make. */
function setup() {
  const sources: { kind: string; type: string | undefined; frequency: Change[]; started: number; stopped: number | null }[] = [];
  const made: Record<'gain' | 'pan' | 'bend', Change[][]> = { gain: [], pan: [], bend: [] };
  const param = () => {
    const changes: Change[] = [];
    const add = (what: string) => (value: number, when: number) => void changes.push([what, value, when]);
    return {
      changes,
      value: 0,
      setValueAtTime: add('set'),
      linearRampToValueAtTime: add('ramp'),
      exponentialRampToValueAtTime: add('curve'),
      setTargetAtTime: add('fade'),
      cancelScheduledValues: () => {},
    };
  };
  const node = <T extends object>(props: T) => Object.assign(props, { connect: <N>(to: N): N => to, disconnect: () => {} });
  const source = (kind: string) => {
    const frequency = param();
    const s = { kind, type: undefined as string | undefined, frequency: frequency.changes, started: -1, stopped: null as number | null };
    sources.push(s);
    return node({
      frequency,
      detune: param(),
      buffer: null,
      loop: false,
      set type(type: string) {
        s.type = type;
      },
      start: (when: number) => void (s.started = when),
      stop: (when = 0) => void (s.stopped = when),
    });
  };
  const kept = (name: keyof typeof made) => {
    const p = param();
    made[name].push(p.changes);
    return p;
  };
  const ctx = {
    sampleRate: 100,
    currentTime: 0,
    createOscillator: () => source('wave'),
    createBufferSource: () => source('noise'),
    createConstantSource: () => node({ offset: kept('bend'), start: () => {}, stop: () => {} }),
    createGain: () => node({ gain: kept('gain') }),
    createStereoPanner: () => node({ pan: kept('pan') }),
    createBiquadFilter: () => node({ type: '', frequency: param(), Q: param() }),
    createBuffer: (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  };
  // Only the parts SimpleSynth uses, so not a real one.
  const synth = new SimpleSynth(ctx as unknown as MusicOutput, {} as AudioNode);
  const play = (when: number, action: MusicAction, channel = 0): void => synth.play({ time: 0, channel, ...action }, when);
  return { synth, sources, made, play };
}
const on = (note: number, velocity = 100): MusicAction => ({ type: 'on', note, velocity });
const off = (note: number): MusicAction => ({ type: 'off', note });
const knob = (controller: number, value: number): MusicAction => ({ type: 'controller', controller, value });

describe('SimpleSynth', () => {
  it('a note’s pitch doubles every 12 semitones; note 69 is the A that orchestras tune to', () => {
    expect([57, 69, 81].map(noteFrequency)).toEqual([220, 440, 880]);
    expect(noteFrequency(60)).toBeCloseTo(261.63, 2); // middle C
  });

  it('a note starts and stops when it’s told, a little after for its fade', () => {
    const { sources, play } = setup();
    play(2, on(69));
    expect(sources).toMatchObject([{ kind: 'wave', frequency: [['set', 440, 2]], started: 2, stopped: null }]);
    play(3, off(69));
    expect(sources[0]!.stopped).toBeGreaterThan(3);
    expect(sources[0]!.stopped).toBeLessThan(5);
  });

  it('the instrument chooses the wave', () => {
    const { sources, play } = setup();
    for (const program of [0, 16, 30, 73]) {
      play(0, { type: 'program', program });
      play(0, on(60));
    }
    expect(sources.map((s) => s.type)).toEqual(['triangle', 'square', 'sawtooth', 'sine']); // piano, organ, guitar, flute
  });

  it('with the pedal down, notes ring until it comes up', () => {
    const { sources, play } = setup();
    play(0, knob(64, 127));
    play(0, on(60));
    play(1, off(60));
    expect(sources[0]!.stopped).toBeNull();
    play(4, knob(64, 0));
    expect(sources[0]!.stopped).toBeGreaterThan(4);
  });

  it('the same note twice: each “off” lets go of one, the older first', () => {
    const { sources, play } = setup();
    play(0, on(60));
    play(1, on(60));
    play(2, off(60));
    expect(sources.map((s) => s.stopped !== null)).toEqual([true, false]);
  });

  it('bends by 2 semitones at most, unless the song asks for more: Freedoom’s ask for 12', () => {
    const { made, play } = setup();
    play(1, { type: 'bend', value: 16384 - 4096 }); // halfway up
    play(2, knob(101, 0)); // "the setting I mean is number 0, the bend's range"
    play(2, knob(100, 0));
    play(2, knob(6, 12));
    play(3, { type: 'bend', value: 0 }); // all the way down
    play(4, knob(100, 2)); // another setting, which we don't have
    play(4, knob(6, 64));
    expect(made.bend[0]).toEqual([['set', 100, 1], ['set', 600, 2], ['set', -1200, 3]]); // in hundredths of a semitone
  });

  it('volume and pan are the channel’s own', () => {
    const { made, play } = setup();
    play(0, on(60), 0);
    play(0, on(60), 1);
    play(1, knob(10, 0), 1);
    play(1, knob(10, 127), 1);
    expect(made.pan).toEqual([[], [['set', -1, 1], ['set', 1, 1]]]);
  });

  it('channel 9 is drums: its notes choose one, and end by themselves', () => {
    const { sources, play } = setup();
    play(1, on(36), 9); // bass drum: a falling wave
    play(1, on(42), 9); // closed hi-hat: a tick of noise
    play(1, on(49), 9); // crash cymbal: a long one
    play(1.01, off(49), 9);
    expect(sources.map((s) => s.kind)).toEqual(['wave', 'noise', 'noise']);
    const [kick, hat, crash] = sources.map((s) => s.stopped! - 1);
    expect(kick).toBeLessThan(0.6);
    expect(hat).toBeLessThan(crash! / 4);
  });

  it('silence stops everything, notes to come included; the instruments stay until a reset', () => {
    const { synth, sources, play } = setup();
    play(0, { type: 'program', program: 30 });
    play(0, on(60));
    play(5, on(62));
    synth.silence();
    expect(sources.map((s) => s.stopped)).toEqual([0, 0]);
    play(6, on(60));
    synth.reset();
    play(7, on(60));
    expect(sources.slice(2).map((s) => s.type)).toEqual(['sawtooth', 'triangle']);
  });
});
