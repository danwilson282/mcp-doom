/**
 * The "faithful core" boundary, enforced as a test.
 *
 * src/core must stay pure: no imports from src/platform, no Node built-ins,
 * and no host globals (DOM, timers, wall clock, Math.random, crypto). tsconfig.core.json
 * already rejects DOM globals at compile time; this test catches what the type
 * checker can't see: import paths and banned-but-typed globals like Math.random.
 */
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const CORE_DIR = import.meta.dirname;
const PLATFORM_DIR = resolve(CORE_DIR, '..', 'platform');

/** Every non-test .ts file under src/core. */
function coreSourceFiles(dir = CORE_DIR): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return coreSourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

/** Module specifiers from `import ... from 'x'`, `export ... from 'x'`, `import 'x'` and `import('x')`. */
export function importSpecifiers(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g;
  return [...source.matchAll(pattern)].map((m) => m[1]!);
}

const NODE_BUILTINS = new Set([
  'assert', 'buffer', 'child_process', 'crypto', 'events', 'fs', 'fs/promises',
  'http', 'https', 'net', 'os', 'path', 'perf_hooks', 'process', 'stream',
  'timers', 'url', 'util', 'worker_threads', 'zlib',
]);

/** Why `specifier` (imported by `file`) breaks the boundary, or null if it's fine. */
export function importViolation(file: string, specifier: string): string | null {
  if (specifier.startsWith('node:') || NODE_BUILTINS.has(specifier)) {
    return `imports Node built-in '${specifier}'`;
  }
  if (specifier.startsWith('.')) {
    const target = resolve(file, '..', specifier);
    if (target === PLATFORM_DIR || target.startsWith(PLATFORM_DIR + sep)) {
      return `imports platform code '${specifier}'`;
    }
    return null;
  }
  // Bare package imports: core has no runtime dependencies (yet). Any we add
  // later must be pure and get listed here deliberately.
  return `imports package '${specifier}'`;
}

/** Host globals that must never appear in core, even if they would type-check. */
const BANNED_GLOBALS: [RegExp, string][] = [
  [/\bMath\.random\b/, 'Math.random (use the RNG table)'],
  [/\bcrypto\b/, 'crypto (a second randomness source; use the RNG table)'],
  [/\bDate\b/, 'Date (no wall clock; time is tics)'],
  [/\bperformance\b/, 'performance (no wall clock)'],
  [/\b(?:setTimeout|setInterval|requestAnimationFrame)\b/, 'timers (the platform drives tics)'],
  [/\b(?:window|document|globalThis|process)\b/, 'host global'],
  [
    /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|PI)\b/,
    'float trig (use the trig tables: finesine, finetangent, tantoangle)',
  ],
];

/** Why `source` breaks the "no host globals" rule: one reason per banned global it uses. */
export function bannedGlobals(source: string): string[] {
  return BANNED_GLOBALS.filter(([re]) => re.test(source)).map(([, why]) => why);
}

/** Drop comments so prose like "no Date here" doesn't trip the scan. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('src/core architecture', () => {
  const files = coreSourceFiles();

  it('finds core source files to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('imports only other core modules', () => {
    const violations = files.flatMap((file) => {
      const source = stripComments(readFileSync(file, 'utf8'));
      return importSpecifiers(source).flatMap((spec) => {
        const why = importViolation(file, spec);
        return why ? [`${relative(CORE_DIR, file)}: ${why}`] : [];
      });
    });
    expect(violations).toEqual([]);
  });

  it('uses no banned host globals', () => {
    const violations = files.flatMap((file) => {
      const source = stripComments(readFileSync(file, 'utf8'));
      return bannedGlobals(source).map((why) => `${relative(CORE_DIR, file)}: ${why}`);
    });
    expect(violations).toEqual([]);
  });
});

// The scanner must itself be right, or a green test means nothing.
describe('import scanner', () => {
  const coreFile = join(CORE_DIR, 'render', 'r_main.ts');

  it('extracts specifiers from every import form', () => {
    const src = `
      import { a } from './a';
      import type { B } from "../b";
      export * from './c';
      import './side-effect';
      const d = await import('./d');
    `;
    expect(importSpecifiers(src)).toEqual(['./a', '../b', './c', './side-effect', './d']);
  });

  it.each([
    ['../../platform/browser/canvas', /platform/],
    ['node:fs', /Node built-in/],
    ['fs', /Node built-in/],
    ['lodash', /package/],
  ])('rejects %s', (spec, why) => {
    expect(importViolation(coreFile, spec)).toMatch(why);
  });

  it.each(['../math/fixed', './r_bsp', '../wad/wad'])('allows %s', (spec) => {
    expect(importViolation(coreFile, spec)).toBeNull();
  });
});

describe('banned globals scanner', () => {
  it.each([
    ['Math.random()', /RNG table/],
    ['crypto.getRandomValues(buf)', /RNG table/],
    ['crypto.randomUUID()', /RNG table/],
    ['Date.now()', /wall clock/],
    ['Math.sin(a)', /trig tables/],
    ['Math.cos(a)', /trig tables/],
    ['Math.tan(a)', /trig tables/],
    ['Math.atan2(y, x)', /trig tables/],
    ['Math.PI * 2', /trig tables/],
  ])('rejects %s', (src, why) => {
    expect(bannedGlobals(src).join('\n')).toMatch(why);
  });

  it.each(['finesine[toFineIndex(a)]', 'Math.imul(a, b)', 'Math.abs(x) | 0', 'const sine = 1'])('allows %s', (src) => {
    expect(bannedGlobals(src)).toEqual([]);
  });
});
