/**
 * trig-tables: rebuild the trig tables from scratch and diff them against
 * the canonical ones in src/core/math/tables.data.ts.
 *
 *   npx tsx tools/trig-tables.ts
 *
 * This is the recipe id disabled with `#if 0` in r_main.c (R_InitTables and
 * R_InitPointToAngle) once the tables were pasted into tables.c. It shows
 * how the tables *could* be made; the engine still ships id's numbers,
 * because only an exact copy of C's float behaviour gives the same bits.
 * Tools may use Math.sin; src/core may not.
 */
import { pathToFileURL } from 'node:url';
import { finesine, finetangent, tantoangle } from '../src/core/math/tables';

const FINEANGLES = 8192;
const FRACUNIT = 65536;
const SLOPERANGE = 2048;

/**
 * 'float' copies the C: `float` variables (Math.fround rounds a double to
 * the nearest 32-bit float) and the DOS build's PI, 3.141592657 (one digit
 * off: π is 3.14159265358…). 'double' is the obvious JS translation.
 */
export type Precision = 'float' | 'double';

export interface GeneratedTables {
  finesine: number[];
  finetangent: number[];
  tantoangle: number[];
}

export function generateTables(precision: Precision): GeneratedTables {
  const float = precision === 'float' ? Math.fround : (x: number) => x;
  const PI = precision === 'float' ? 3.141592657 : Math.PI;
  const range = (n: number) => Array.from({ length: n }, (_, i) => i);

  return {
    // a = (i + 0.5)·PI·2/FINEANGLES  (float a);  t = FRACUNIT·sin(a)  (int t)
    finesine: range((5 * FINEANGLES) / 4).map((i) => {
      const a = float(((i + 0.5) * PI * 2) / FINEANGLES);
      return Math.trunc(FRACUNIT * Math.sin(a));
    }),
    // a = (i - FINEANGLES/4 + 0.5)·PI·2/FINEANGLES;  fv = FRACUNIT·tan(a)  (float fv)
    finetangent: range(FINEANGLES / 2).map((i) => {
      const a = float(((i - FINEANGLES / 4 + 0.5) * PI * 2) / FINEANGLES);
      return Math.trunc(float(FRACUNIT * Math.tan(a)));
    }),
    // f = atan((float)i / SLOPERANGE) / (PI·2)  (float f);  t = 0xffffffff·f,
    // where unsigned × float is a float multiply, so 0xffffffff becomes 2^32.
    tantoangle: range(SLOPERANGE + 1).map((i) => {
      const f = float(Math.atan(float(i / SLOPERANGE)) / (PI * 2));
      return Math.trunc(float(float(0xffffffff) * f));
    }),
  };
}

export interface TableDiff {
  mismatches: number;
  maxDelta: number;
  /** -1 when the tables match. */
  firstIndex: number;
}

export function diffTable(generated: ArrayLike<number>, canonical: ArrayLike<number>): TableDiff {
  let mismatches = 0;
  let maxDelta = 0;
  let firstIndex = -1;
  for (let i = 0; i < canonical.length; i++) {
    const delta = Math.abs(generated[i]! - canonical[i]!);
    if (delta === 0) continue;
    mismatches++;
    maxDelta = Math.max(maxDelta, delta);
    if (firstIndex < 0) firstIndex = i;
  }
  return { mismatches, maxDelta, firstIndex };
}

/** One row per table and precision: how far the generated table is from canonical. */
export function trigTablesReport(): string {
  const canonical = { finesine, finetangent, tantoangle };
  const generated = { float: generateTables('float'), double: generateTables('double') };
  const lines = ['table        precision  mismatches  max delta  first bad index'];
  for (const name of ['finesine', 'finetangent', 'tantoangle'] as const) {
    for (const precision of ['float', 'double'] as const) {
      const d = diffTable(generated[precision][name], canonical[name]);
      const first = d.firstIndex < 0 ? '-' : String(d.firstIndex);
      lines.push(
        `${name.padEnd(11)}  ${precision.padEnd(9)}  ${String(d.mismatches).padStart(10)}  ` +
          `${String(d.maxDelta).padStart(9)}  ${first.padStart(15)}`,
      );
    }
  }
  return lines.join('\n');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(trigTablesReport());
}
