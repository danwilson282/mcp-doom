import { describe, expect, it } from '@jest/globals';
import { SFX_NAMES, type SoundEvent, startSound } from './sounds';

describe('SFX_NAMES (S_sfx)', () => {
  it('are all different, and each fits a lump name with DS in front', () => {
    expect(new Set(SFX_NAMES).size).toBe(SFX_NAMES.length);
    expect(SFX_NAMES.filter((sfx) => !/^[a-z0-9]{1,6}$/.test(sfx))).toEqual([]);
  });
});

describe('startSound (S_StartSound)', () => {
  it('adds an event, in order, keeping the origin itself so it can be followed', () => {
    const sounds: SoundEvent[] = [];
    const origin = { x: 1, y: 2 };
    startSound({ sounds }, origin, 'pistol');
    startSound({ sounds }, null, 'itemup');
    expect(sounds.map(({ sfx }) => sfx)).toEqual(['pistol', 'itemup']);
    expect(sounds[0]!.origin).toBe(origin);
    expect(sounds[1]!.origin).toBeNull();
  });
});
