/**
 * The agent layer's boundary: it runs under Node and in a web page, so it
 * may use neither. It imports core and itself, nothing else, and core
 * doesn't know it's there. The same idea as core's own architecture test;
 * tsconfig.core.json covers this folder too, so DOM and Node types don't
 * compile here.
 */
import { describe, expect, it } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const AGENT = import.meta.dirname;
const CORE = resolve(AGENT, '..', 'core');

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => join(dir, name));

/** Without comments, so prose can mention what code can't use. */
const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

const imports = (source: string): string[] => [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!);

const inside = (path: string, dir: string): boolean => path === dir || path.startsWith(dir + sep);

/** Whether `file` may import `specifier`: a relative path that stays in one of `dirs`. */
function allowed(file: string, specifier: string, dirs: readonly string[]): boolean {
  const target = resolve(file, '..', specifier);
  return specifier.startsWith('.') && dirs.some((dir) => inside(target, dir));
}

const BANNED = /\b(?:Math\.random|crypto|Date|performance|setTimeout|setInterval|requestAnimationFrame|window|document|globalThis|process|Buffer)\b/;

describe('src/agent architecture', () => {
  const files = sourceFiles(AGENT);

  it('has files to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('imports only core and itself', () => {
    const bad = files.flatMap((file) => imports(code(file)).filter((spec) => !allowed(file, spec, [AGENT, CORE])).map((spec) => `${relative(AGENT, file)}: ${spec}`));
    expect(bad).toEqual([]);
  });

  it('uses no clock, timer, randomness or host global', () => {
    expect(files.filter((file) => BANNED.test(code(file))).map((file) => relative(AGENT, file))).toEqual([]);
  });

  it('core never imports it', () => {
    const bad = sourceFiles(CORE).filter((file) => imports(code(file)).some((spec) => spec.startsWith('.') && inside(resolve(file, '..', spec), AGENT)));
    expect(bad).toEqual([]);
  });
});

// The check has to be right itself, or a green test means nothing.
describe('the check', () => {
  const file = join(AGENT, 'config', 'x.ts');
  it.each([['../../core/game', true], ['../run', true], ['../../platform/node/png', false], ['node:fs', false], ['fs', false], ['zod', false]])('%s: %s', (spec, ok) => {
    expect(allowed(file, spec, [AGENT, CORE])).toBe(ok);
  });
  it.each(['Date.now()', 'process.env', 'Math.random()'])('catches %s', (source) => {
    expect(BANNED.test(source)).toBe(true);
  });
});
