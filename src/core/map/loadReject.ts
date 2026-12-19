/**
 * The reject matrix: one bit per (looker sector, target sector) pair. A set
 * bit means "nothing in s1 can ever see anything in s2", worked out by the
 * node builder. Our `rejectmatrix` global (p_local.h).
 */
export interface Reject {
  numsectors: number;
  /** Bit `s1 * numsectors + s2`, low bit of each byte first. Always full size. */
  matrix: Uint8Array;
}

/**
 * REJECT → the matrix. The original just cached the lump
 * (`rejectmatrix = W_CacheLumpNum(...)` in `P_SetupLevel`, p_setup.c).
 *
 * VANILLA QUIRK: vanilla never checked the lump's size. Bits past the end of
 * a short REJECT were read from whatever memory followed it, so those pairs
 * behaved unpredictably. We copy the lump into a full-size, zero-filled
 * matrix instead: a missing bit reads as 0 ("maybe"), which only costs a
 * sight check, never wrongly skips one. (Ports that emulate the overflow,
 * like PrBoom+, do it for demo compatibility; we don't, yet.)
 */
export function loadReject(lump: Uint8Array, numsectors: number): Reject {
  const matrix = new Uint8Array(Math.ceil((numsectors * numsectors) / 8));
  matrix.set(lump.subarray(0, matrix.length));
  return { numsectors, matrix };
}

/**
 * Could a thing in sector `s1` possibly see one in sector `s2`? `false` is
 * certain; `true` only means "maybe: run the real line-of-sight check". The
 * early-out at the top of `P_CheckSight` (p_sight.c).
 */
export function canPossiblySee(reject: Reject, s1: number, s2: number): boolean {
  const pnum = s1 * reject.numsectors + s2;
  return (reject.matrix[pnum >> 3]! & (1 << (pnum & 7))) === 0;
}
