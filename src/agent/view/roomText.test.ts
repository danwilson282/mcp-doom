import { describe, expect, it } from '@jest/globals';
import { ROOM_CHARS } from '../config/limits';
import type { End, Passed, Ray, Room } from './room';
import { roomText } from './roomText';

const ray = (bearing: number, end: Partial<End> & Pick<End, 'kind' | 'at'>, passed: Partial<Passed>[] = []): Ray => ({
  bearing,
  end: { height: null, line: -1, ...end },
  passed: passed.map((p) => ({ at: 100, up: null, drop: false, ...p })),
});
const room = (...rays: Ray[]): Room => ({ floor: null, ceiling: 128, rays });
/** The text without its first line, which is about where you stand. */
const lines = (...rays: Ray[]): string[] => roomText(room(...rays)).split('\n').slice(1);

describe('roomText', () => {
  it('starts with where you stand', () => {
    expect(roomText({ floor: null, ceiling: 128, rays: [] })).toBe('ceiling 128 up');
    expect(roomText({ floor: 'green liquid', ceiling: null, rays: [] })).toBe('standing in green liquid, open sky');
    expect(roomText({ floor: 'rock with glowing red cracks', ceiling: 72, rays: [] })).toBe('standing on rock with glowing red cracks, ceiling 72 up');
  });

  it('neighbours that say the same share a line, with how far from and to', () => {
    expect(lines(ray(6, { kind: 'wall', at: 124 }), ray(3, { kind: 'wall', at: 141 }), ray(0, { kind: 'wall', at: 163 }), ray(-3, { kind: 'door', at: 170 }))).toEqual([
      'left 6 to ahead: wall 120-160',
      'right 3: door 170',
    ]);
  });

  it('a jump in distance is a corner or a way through, unless it’s all one wall', () => {
    expect(lines(ray(3, { kind: 'wall', at: 100 }), ray(0, { kind: 'wall', at: 400 }))).toEqual(['left 3: wall 100', 'ahead: wall 400']);
    const line = 7;
    expect(lines(ray(3, { kind: 'wall', at: 100, line }), ray(0, { kind: 'wall', at: 400, line }))).toEqual(['left 3 to ahead: wall 100-400']);
  });

  it('what’s on the way comes first, nearest first', () => {
    expect(lines(ray(0, { kind: 'wall', at: 500 }, [{ at: 96, up: 16 }, { at: 200, up: -64, drop: true, floor: 'red liquid' }]))).toEqual([
      'ahead: small steps up 16, drop 64 at 200 to red liquid, wall 500',
    ]);
    expect(lines(ray(0, { kind: 'wall', at: 500 }, [{ at: 96, up: 0, floor: 'red liquid' }, { at: 200, up: 0, floor: null }]))).toEqual([
      'ahead: red liquid at 100, plain floor at 200, wall 500',
    ]);
    expect(lines(ray(0, { kind: 'hidden', at: 300 }, [{ at: 96, up: null, drop: true }]))).toEqual(['ahead: drop at 100, bottom out of sight, hidden past 300']);
  });

  it('steps you can walk up or down never split a line: they’re summed up', () => {
    const steps = (...ups: (number | null)[]) => ups.map((up, i) => ({ at: 100 + 32 * i, up }));
    expect(lines(ray(0, { kind: 'wall', at: 500 }, steps(8, 8, 8, 8)))).toEqual(['ahead: small steps up 32, wall 500']);
    expect(lines(ray(3, { kind: 'wall', at: 500 }, steps(8, 8)), ray(0, { kind: 'wall', at: 500 }, steps(8, 8, 24)))).toEqual(['left 3 to ahead: small steps up 16-40, wall 500']);
    expect(lines(ray(3, { kind: 'wall', at: 500 }, steps(-8, 16)), ray(0, { kind: 'wall', at: 500 }))).toEqual(['left 3 to ahead: small steps up and down, wall 500']);
    expect(lines(ray(0, { kind: 'wall', at: 500 }, steps(null)))).toEqual(['ahead: small steps down, wall 500']);
  });

  it('a drop some rays can see the bottom of is one drop', () => {
    const drop = (up: number | null) => [{ at: 100, up, drop: true }];
    expect(lines(ray(3, { kind: 'wall', at: 500 }, drop(null)), ray(0, { kind: 'wall', at: 500 }, drop(-64)))).toEqual(['left 3 to ahead: drop 64 at 100, wall 500']);
  });

  it('says why you can’t go on', () => {
    const says = (end: Parameters<typeof ray>[1]): string => lines(ray(0, end))[0]!;
    expect(says({ kind: 'ledge', at: 200, height: 40 })).toBe('ahead: ledge 40 up at 200, too high');
    expect(says({ kind: 'ledge', at: 200 })).toBe('ahead: far side at 200');
    expect(says({ kind: 'low', at: 200, height: 40 })).toBe('ahead: gap 40 high at 200, too low');
    expect(says({ kind: 'bars', at: 200 })).toBe('ahead: see-through barrier 200');
    expect(says({ kind: 'switch', at: 200 })).toBe('ahead: switch 200');
    expect(says({ kind: 'dark', at: 200 })).toBe('ahead: too dark past 200');
    expect(says({ kind: 'far', at: 2048 })).toBe('ahead: clear past 2000');
  });

  it('too long: it gives up detail, not one side of the room', () => {
    const floors: Partial<Passed>[] = [{ at: 100, up: 0, floor: 'red liquid' }, { at: 200, up: 0, floor: null }, { at: 210, up: 8 }];
    const busy = (n: number) => Array.from({ length: n }, (_, i) => ray(n / 2 - i, { kind: i % 2 ? 'wall' : 'door', at: 300 }, floors));
    expect(lines(...busy(4))[0]).toBe('left 2: small steps up 8, red liquid at 100, plain floor at 200, door 300');
    const text = roomText(room(...busy(30)));
    expect(text.length).toBeLessThanOrEqual(ROOM_CHARS);
    expect(text).toMatch(/^left 15: door 300$/m);
    expect(text).toMatch(/^right 14: wall 300$/m);
  });

  it('is never too long, and says when it’s cut', () => {
    const many = Array.from({ length: 80 }, (_, i) => ray(40 - i, { kind: i % 2 ? 'wall' : 'door', at: 100 }));
    const text = roomText(room(...many));
    expect(text.length).toBeLessThanOrEqual(ROOM_CHARS);
    expect(text).toMatch(/\n\.\.\.$/);
  });
});
