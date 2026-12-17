import { describe, expect, it } from '@jest/globals';
import { finesine, finetangent, tantoangle } from '../src/core/math/tables';
import { diffTable, generateTables, trigTablesReport } from './trig-tables';

describe('generateTables', () => {
  it('makes tables of the canonical sizes', () => {
    const t = generateTables('float');
    expect([t.finesine.length, t.finetangent.length, t.tantoangle.length]).toEqual([10240, 4096, 2049]);
  });

  it("rebuilds all three canonical tables bit for bit with C's 32-bit float maths", () => {
    const t = generateTables('float');
    expect(diffTable(t.finesine, finesine).mismatches).toBe(0);
    expect(diffTable(t.finetangent, finetangent).mismatches).toBe(0);
    expect(diffTable(t.tantoangle, tantoangle).mismatches).toBe(0);
  });

  it('gets hundreds of entries wrong with plain JS doubles', () => {
    const t = generateTables('double');
    expect(diffTable(t.finesine, finesine)).toEqual({ mismatches: 33, maxDelta: 1, firstIndex: 455 });
    expect(diffTable(t.finetangent, finetangent)).toEqual({ mismatches: 204, maxDelta: 18994, firstIndex: 0 });
    expect(diffTable(t.tantoangle, tantoangle)).toEqual({ mismatches: 1883, maxDelta: 16, firstIndex: 20 });
  });
});

describe('diffTable', () => {
  it('counts mismatches, the largest difference and the first bad index', () => {
    expect(diffTable([1, 2, 3, 4], [1, 5, 3, 3])).toEqual({ mismatches: 2, maxDelta: 3, firstIndex: 1 });
    expect(diffTable([1, 2], [1, 2])).toEqual({ mismatches: 0, maxDelta: 0, firstIndex: -1 });
  });
});

describe('trigTablesReport', () => {
  it('prints one row per table and precision', () => {
    const report = trigTablesReport();
    console.log(`Lesson 06: regenerating the trig tables\n${report}`);
    expect(report).toBe(
      [
        'table        precision  mismatches  max delta  first bad index',
        'finesine     float               0          0                -',
        'finesine     double             33          1              455',
        'finetangent  float               0          0                -',
        'finetangent  double            204      18994                0',
        'tantoangle   float               0          0                -',
        'tantoangle   double           1883         16               20',
      ].join('\n'),
    );
  });
});
