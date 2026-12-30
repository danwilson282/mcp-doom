import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostedFiles } from './hosted-wads';

const folders: string[] = [];
const folder = (): string => {
  const made = mkdtempSync(join(tmpdir(), 'wads-'));
  folders.push(made);
  return made;
};
afterEach(() => {
  for (const made of folders.splice(0)) rmSync(made, { recursive: true });
});
const listIn = (files: ReturnType<typeof hostedFiles>): unknown => JSON.parse(String(files.find(({ fileName }) => fileName === 'wads/index.json')!.source));

describe('hostedFiles', () => {
  it('the WADs in the folder, and a list of them', () => {
    const from = folder();
    writeFileSync(join(from, 'b.wad'), 'IWAD12');
    writeFileSync(join(from, 'A.WAD'), 'IWAD');
    writeFileSync(join(from, 'LICENSE.txt'), 'words');
    writeFileSync(join(from, '.DS_Store'), '');
    mkdirSync(join(from, 'old.wad'));
    const files = hostedFiles(from);
    expect(files.map(({ fileName }) => fileName).sort()).toEqual(['wads/A.WAD', 'wads/LICENSE.txt', 'wads/b.wad', 'wads/index.json']);
    expect(listIn(files)).toEqual([{ name: 'A.WAD', size: 4 }, { name: 'b.wad', size: 6 }]);
    expect(String(files.find(({ fileName }) => fileName === 'wads/b.wad')!.source)).toBe('IWAD12');
  });

  it('no folder, or an empty one, is an empty list', () => {
    expect(listIn(hostedFiles(folder()))).toEqual([]);
    expect(listIn(hostedFiles(join(folder(), 'nowhere')))).toEqual([]);
  });
});
