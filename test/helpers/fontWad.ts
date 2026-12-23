import { patchLump, solidPatchLump } from './patchBuilder';
import type { LumpSpec } from './wadBuilder';

/** How wide `fontLumps` makes the character with this code: 4 to 8. */
export const glyphWidth = (code: number): number => 4 + (code % 5);

/**
 * The 63 characters of a WAD's font (STCFN033–STCFN095), 7 high and
 * `glyphWidth` wide, each a solid block whose colour is its character code,
 * so a test can read back which letter was drawn. "A" is only its left column.
 */
export function fontLumps(): LumpSpec[] {
  return Array.from({ length: 63 }, (_, i) => {
    const code = 33 + i;
    const data =
      code === 65
        ? patchLump({ width: glyphWidth(65), height: 7, columns: [[{ topdelta: 0, pixels: Array<number>(7).fill(65) }]] })
        : solidPatchLump(glyphWidth(code), 7, code);
    return { name: `STCFN${String(code).padStart(3, '0')}`, data };
  });
}
