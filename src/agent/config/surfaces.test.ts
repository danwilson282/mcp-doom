import { describe, expect, it } from '@jest/globals';
import { FLOORS, floorLook, wallLook } from './surfaces';

describe('wallLook', () => {
  it.each([
    ['BIGDOOR2', 'door'],
    ['Bigdoor2', 'door'],
    ['DOOR3', 'door'],
    ['EXITDOOR', 'door'],
    ['SW1COMP', 'switch'],
    ['SW2EXIT', 'switch'],
    ['MIDGRATE', 'bars'],
    ['STARTAN3', 'wall'],
    ['DOORSTOP', 'wall'],
    ['DOORBLU', 'wall'],
    ['-', 'wall'],
  ])('%s: %s', (texture, look) => {
    expect(wallLook(texture)).toBe(look);
  });
});

describe('floorLook', () => {
  it('liquids by colour, plain floors not at all', () => {
    expect(floorLook('NUKAGE3')).toBe('green liquid');
    expect(floorLook('SLIME05')).toBe('brown liquid');
    expect(floorLook('SLIME14')).toBeNull(); // metal plates, whatever its name says
    expect(floorLook('FLOOR4_8')).toBeNull();
  });

  it('no look gives away a name, or that it hurts', () => {
    for (const [, look] of FLOORS) expect(look).not.toMatch(/nukage|slime|lava|blood|acid|toxic|hurt|damag|burn/i);
  });
});
