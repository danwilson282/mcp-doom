import { describe, expect, it } from '@jest/globals';
import { ANG90, ANG180, ANG270, angleToDegrees, toFineIndex } from './angle';
import { fixedToString, toFixed } from './fixed';
import { pointToAngle } from './pointToAngle';
import { finecosine, finesine } from './tables';

/**
 * Lesson 06's observable outcome: pointToAngle for a point in each octant
 * (and on each axis), then sine and cosine at the four cardinal angles.
 */

function bam(angle: number): string {
  return `0x${angle.toString(16).padStart(8, '0')}`;
}

function angleRow(label: string, x: number, y: number): string {
  const angle = pointToAngle(toFixed(x), toFixed(y));
  const point = `(${x}, ${y})`;
  return `${label.padEnd(10)} ${point.padEnd(9)} ${bam(angle)} ${angleToDegrees(angle).toFixed(4).padStart(9)}°`;
}

function sineRow(label: string, angle: number): string {
  const i = toFineIndex(angle);
  const sin = finesine[i]!;
  const cos = finecosine[i]!;
  return (
    `${label.padEnd(5)} ${bam(angle)}  fine ${String(i).padStart(4)}  ` +
    `sin ${String(sin).padStart(6)} ${fixedToString(sin).padStart(8)}  ` +
    `cos ${String(cos).padStart(6)} ${fixedToString(cos).padStart(8)}`
  );
}

function table(): string {
  return [
    'where      point     BAM        degrees',
    angleRow('octant 0', 3, 1),
    angleRow('octant 1', 1, 3),
    angleRow('octant 2', -1, 3),
    angleRow('octant 3', -3, 1),
    angleRow('octant 4', -3, -1),
    angleRow('octant 5', -1, -3),
    angleRow('octant 6', 1, -3),
    angleRow('octant 7', 3, -1),
    angleRow('east', 1, 0),
    angleRow('north', 0, 1),
    angleRow('west', -1, 0),
    angleRow('south', 0, -1),
    '',
    sineRow('0°', 0),
    sineRow('90°', ANG90),
    sineRow('180°', ANG180),
    sineRow('270°', ANG270),
  ].join('\n');
}

describe('pointToAngle and finesine table (observable outcome)', () => {
  it('prints one point per octant, the axes, and the cardinal sines', () => {
    const out = table();
    console.log(`Lesson 06: binary angles and trig tables\n${out}`);

    expect(out).toBe(
      [
        'where      point     BAM        degrees',
        'octant 0   (3, 1)    0x0d18ec80   18.4182°',
        'octant 1   (1, 3)    0x32e7137f   71.5818°',
        'octant 2   (-1, 3)   0x4d18ec80  108.4182°',
        'octant 3   (-3, 1)   0x72e7137f  161.5818°',
        'octant 4   (-3, -1)  0x8d18ec80  198.4182°',
        'octant 5   (-1, -3)  0xb2e7137f  251.5818°',
        'octant 6   (1, -3)   0xcd18ec80  288.4182°',
        'octant 7   (3, -1)   0xf2e71380  341.5818°',
        'east       (1, 0)    0x00000000    0.0000°',
        'north      (0, 1)    0x3fffffff   90.0000°',
        'west       (-1, 0)   0x7fffffff  180.0000°',
        'south      (0, -1)   0xc0000000  270.0000°',
        '',
        '0°    0x00000000  fine    0  sin     25  0.00038  cos  65535  0.99998',
        '90°   0x40000000  fine 2048  sin  65535  0.99998  cos    -25 -0.00038',
        '180°  0x80000000  fine 4096  sin    -25 -0.00038  cos -65535 -0.99998',
        '270°  0xc0000000  fine 6144  sin -65535 -0.99998  cos     25  0.00038',
      ].join('\n'),
    );
  });
});
