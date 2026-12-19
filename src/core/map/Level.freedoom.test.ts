import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { leavesFromRoot } from '../../../test/helpers/bspWalk';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { getMapLumps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { loadLevel } from './Level';
import { canPossiblySee } from './loadReject';

/**
 * Lessons 09–10 on real data: freedoom2 MAP01's BSP lumps, things and
 * reject matrix, checked against the lump sizes and against what any correct
 * BSP tree must satisfy. The blockmap has its own file.
 */
describeIfWad('freedoom2.wad', 'loadLevel on freedoom2.wad MAP01', (wadPath) => {
  // Copy into a fresh ArrayBuffer: a Node Buffer may be a window on a pooled one.
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const level = loadLevel(wad, 'MAP01');

  it('loads one structure per whole on-disk record', () => {
    const { lumps } = getMapLumps(wad, 'MAP01');
    const records = (index: number, size: number): number => Math.floor(wad.lumps[index]!.size / size);
    expect(level.segs.length).toBe(records(lumps.SEGS, 12));
    expect(level.subsectors.length).toBe(records(lumps.SSECTORS, 4));
    expect(level.nodes.length).toBe(records(lumps.NODES, 28));
    expect(level.things.length).toBe(records(lumps.THINGS, 10));
  });

  it('is a binary tree: one fewer node than subsectors', () => {
    expect(level.nodes.length).toBe(level.subsectors.length - 1);
  });

  it('reaches every subsector exactly once from the root', () => {
    const leaves = leavesFromRoot(level);
    expect(leaves).toHaveLength(level.subsectors.length);
    expect(new Set(leaves).size).toBe(level.subsectors.length);
  });

  it('gives every subsector at least one seg, all facing its sector', () => {
    for (const { numlines, firstline, sector } of level.subsectors) {
      expect(numlines).toBeGreaterThanOrEqual(1);
      for (const seg of level.segs.slice(firstline, firstline + numlines)) expect(seg.frontsector).toBe(sector);
    }
  });

  it('has exactly one player 1 start', () => {
    expect(level.things.filter((t) => t.type === 1)).toHaveLength(1);
  });

  it('has a full-size reject matrix that never hides a sector from itself', () => {
    const { lumps } = getMapLumps(wad, 'MAP01');
    const n = level.sectors.length;
    expect(level.reject.matrix.length).toBe(Math.ceil((n * n) / 8));
    expect(wad.lumps[lumps.REJECT]!.size).toBe(level.reject.matrix.length);
    for (let s = 0; s < n; s++) expect(canPossiblySee(level.reject, s, s)).toBe(true);
  });

  it('really uses reject: most sector pairs are marked as never in sight', () => {
    const n = level.sectors.length;
    let blind = 0;
    for (let s1 = 0; s1 < n; s1++) for (let s2 = 0; s2 < n; s2++) if (!canPossiblySee(level.reject, s1, s2)) blind++;
    expect(blind / (n * n)).toBeGreaterThan(0.5);
  });
});
