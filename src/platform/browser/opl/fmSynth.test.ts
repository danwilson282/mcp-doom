import { describe, expect, it } from '@jest/globals';
import type { GenMidi, MusicEvent } from '../../../core/audio';
import { FmSynth } from './fmSynth';

describe('FmSynth', () => {
  it('passes everything on to the audio thread, in order', () => {
    const sent: unknown[] = [];
    const synth = new FmSynth({ postMessage: (message: unknown) => void sent.push(message) });
    const bank: GenMidi = { instruments: [], percussion: [] };
    const event: MusicEvent = { time: 0, channel: 1, type: 'on', note: 60, velocity: 100 };
    synth.load(bank);
    synth.silence();
    synth.reset();
    synth.play(event, 12.5);
    expect(sent).toEqual([{ type: 'bank', bank }, { type: 'silence' }, { type: 'reset' }, { type: 'play', event, when: 12.5 }]);
  });
});
