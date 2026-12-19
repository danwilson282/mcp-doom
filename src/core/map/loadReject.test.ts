import { describe, expect, it } from '@jest/globals';
import { rejectLump } from '../../../test/helpers/mapBuilder';
import { canPossiblySee, loadReject } from './loadReject';

describe('loadReject + canPossiblySee (P_CheckSight early-out)', () => {
  it('reads bit s1 * numsectors + s2, low bit of each byte first', () => {
    // 3 sectors = 9 bits = 2 bytes. Set only bit 5 (s1 = 1, s2 = 2): 0b0010_0000 in byte 0.
    const reject = loadReject(new Uint8Array([0x20, 0x00]), 3);
    expect(canPossiblySee(reject, 1, 2)).toBe(false);
    expect(canPossiblySee(reject, 2, 1)).toBe(true); // the matrix need not be symmetric
    expect(canPossiblySee(reject, 0, 0)).toBe(true);
  });

  it('reaches into the second byte for the last pair', () => {
    // Bit 8 = s1 2, s2 2 (bit 0 of byte 1).
    const reject = loadReject(new Uint8Array([0x00, 0x01]), 3);
    expect(canPossiblySee(reject, 2, 2)).toBe(false);
    expect(canPossiblySee(reject, 0, 0)).toBe(true);
  });

  it('round-trips the pairs a node builder marked as blind', () => {
    const reject = loadReject(
      rejectLump(4, [
        [0, 3],
        [3, 0],
        [1, 2],
      ]),
      4,
    );
    const blind: string[] = [];
    for (let s1 = 0; s1 < 4; s1++) {
      for (let s2 = 0; s2 < 4; s2++) if (!canPossiblySee(reject, s1, s2)) blind.push(`${s1}→${s2}`);
    }
    expect(blind).toEqual(['0→3', '1→2', '3→0']);
  });

  it('treats a short or empty REJECT as "maybe": it only ever skips work', () => {
    // VANILLA QUIRK: vanilla read past the end into whatever memory followed.
    const empty = loadReject(new Uint8Array(0), 4);
    const short = loadReject(new Uint8Array([0xff]), 4); // 16 bits needed, 8 given
    expect(canPossiblySee(empty, 3, 3)).toBe(true);
    expect(canPossiblySee(short, 0, 1)).toBe(false);
    expect(canPossiblySee(short, 3, 3)).toBe(true);
  });

  it('does not keep a view on the lump bytes it was given', () => {
    const lump = new Uint8Array([0x00, 0x00]);
    const reject = loadReject(lump, 3);
    lump[0] = 0xff;
    expect(canPossiblySee(reject, 0, 0)).toBe(true);
  });
});
