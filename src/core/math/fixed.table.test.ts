import { describe, expect, it } from '@jest/globals';
import { FixedDiv, FixedMul, FRACUNIT, fixedToString, MAXINT, toFixed } from './fixed';

/**
 * Lesson 05's observable outcome: FixedMul and FixedDiv next to the naive
 * floating-point version a web developer would write first.
 */

type Op = 'mul' | 'div';

const naive: Record<Op, (a: number, b: number) => number> = {
  // Looks right, but a * b is a double: past 2^53 its low bits are rounded away.
  mul: (a, b) => Math.floor((a * b) / FRACUNIT) | 0,
  // No guard: 1 / 0 is Infinity, and Infinity | 0 is 0.
  div: (a, b) => Math.trunc((a / b) * FRACUNIT) | 0,
};

const ours: Record<Op, (a: number, b: number) => number> = { mul: FixedMul, div: FixedDiv };

function hex(f: number): string {
  return `0x${(f >>> 0).toString(16).padStart(8, '0')}`;
}

function cell(f: number): string {
  return `${hex(f)} ${fixedToString(f).padStart(12)}`;
}

function table(rows: [Op, number, number][]): string {
  const lines = [
    `op   ${'a'.padEnd(23)}  ${'b'.padEnd(23)}  ${'ours'.padEnd(23)}  ${'naive float'.padEnd(23)}`,
  ];
  for (const [op, a, b] of rows) {
    const o = ours[op](a, b);
    const n = naive[op](a, b);
    lines.push(`${op}  ${cell(a)}  ${cell(b)}  ${cell(o)}  ${cell(n)}${o === n ? '' : '  <- differs'}`);
  }
  return lines.join('\n');
}

const ROWS: [Op, number, number][] = [
  ['mul', 0x18000, 0x20000], //       1.5 × 2
  ['mul', -0x18000, 0x8000], //       -1.5 × 0.5
  ['mul', toFixed(100), toFixed(400)], // wraps in both: 40000 needs 17 whole bits
  ['mul', 0x40000001, 0x3fffffff], // the product needs 60 exact bits
  ['mul', MAXINT, MAXINT], //         2^62: rounding happens, but lands on the right bits
  ['div', 0x30000, 0x20000], //       3 / 2
  ['div', -FRACUNIT, 0x30000], //     -1 / 3 truncates toward zero
  ['div', FRACUNIT, 0], //            1 / 0
  ['div', toFixed(20000), 0x8000], // 20000 / 0.5 overflows
];

describe('FixedMul / FixedDiv table (observable outcome)', () => {
  it('shows where the naive float version goes wrong', () => {
    const out = table(ROWS);
    console.log(`Lesson 05: fixed point vs naive float\n${out}`);

    expect(out).toBe(
      [
        'op   a                        b                        ours                     naive float            ',
        'mul  0x00018000      1.50000  0x00020000      2.00000  0x00030000      3.00000  0x00030000      3.00000',
        'mul  0xfffe8000     -1.50000  0x00008000      0.50000  0xffff4000     -0.75000  0xffff4000     -0.75000',
        'mul  0x00640000    100.00000  0x01900000    400.00000  0x9c400000 -25536.00000  0x9c400000 -25536.00000',
        'mul  0x40000001  16384.00002  0x3fffffff  16383.99998  0xffffffff     -0.00002  0x00000000      0.00000  <- differs',
        'mul  0x7fffffff  32767.99998  0x7fffffff  32767.99998  0xffff0000     -1.00000  0xffff0000     -1.00000',
        'div  0x00030000      3.00000  0x00020000      2.00000  0x00018000      1.50000  0x00018000      1.50000',
        'div  0xffff0000     -1.00000  0x00030000      3.00000  0xffffaaab     -0.33333  0xffffaaab     -0.33333',
        'div  0x00010000      1.00000  0x00000000      0.00000  0x7fffffff  32767.99998  0x00000000      0.00000  <- differs',
        'div  0x4e200000  20000.00000  0x00008000      0.50000  0x7fffffff  32767.99998  0x9c400000 -25536.00000  <- differs',
      ].join('\n'),
    );
  });
});
