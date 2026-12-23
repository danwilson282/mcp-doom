import { describe, expect, it } from '@jest/globals';
import { mapNumber, nextMap } from './mapOrder';

/** The maps played from `first`, taking the exits named in `secrets` by the secret way. */
function playthrough(first: string, secrets: readonly string[] = []): string[] {
  const played = [first];
  for (;;) {
    const at = played.at(-1)!;
    const next = nextMap(at, secrets.includes(at) && played.filter((m) => m === at).length === 1);
    if (!next) return played;
    played.push(next);
    if (played.length > 60) throw new Error('going round in circles');
  }
}

describe('nextMap: MAPxx WADs', () => {
  it('goes straight through to MAP30, the last (printed)', () => {
    const maps = playthrough('MAP01');
    console.log(`normal exits:  ${maps.join(' ')}`);
    expect(maps).toEqual(Array.from({ length: 30 }, (_, i) => `MAP${String(i + 1).padStart(2, '0')}`));
  });

  it('MAP15’s secret exit leads to 31, and 31’s to 32; both come back to 16 (printed)', () => {
    const maps = playthrough('MAP14', ['MAP15', 'MAP31']);
    console.log(`secret exits:  ${maps.slice(0, 6).join(' ')} …`);
    expect(maps.slice(0, 6)).toEqual(['MAP14', 'MAP15', 'MAP31', 'MAP32', 'MAP16', 'MAP17']);
    expect(nextMap('MAP31', false)).toBe('MAP16');
  });

  it('a secret exit anywhere else is a normal one', () => {
    expect(nextMap('MAP04', true)).toBe('MAP05');
  });
});

describe('nextMap: ExMy WADs', () => {
  it('goes from M1 to M8, the end of the episode (printed)', () => {
    const maps = playthrough('E1M1');
    console.log(`normal exits:  ${maps.join(' ')}`);
    expect(maps).toEqual(['E1M1', 'E1M2', 'E1M3', 'E1M4', 'E1M5', 'E1M6', 'E1M7', 'E1M8']);
  });

  it('any secret exit leads to M9, which comes back to a different map in each episode (printed)', () => {
    const back = ['E1M9', 'E2M9', 'E3M9', 'E4M9'].map((m) => nextMap(m, false));
    console.log(`back from M9:  ${back.join(' ')}`);
    expect(nextMap('E1M3', true)).toBe('E1M9');
    expect(back).toEqual(['E1M4', 'E2M6', 'E3M7', 'E4M3']);
  });

  it('nothing follows M8, whichever way you leave', () => {
    expect([nextMap('E1M8', false), nextMap('E1M8', true)]).toEqual([null, null]);
  });
});

describe('mapNumber (gamemap)', () => {
  it('is the number after MAP, or after the M', () => {
    expect([mapNumber('MAP01'), mapNumber('MAP30'), mapNumber('E3M8')]).toEqual([1, 30, 8]);
  });

  it('is 0 for a name that isn’t a map’s', () => {
    expect(mapNumber('START')).toBe(0);
  });
});
