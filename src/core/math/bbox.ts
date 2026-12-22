/**
 * Axis-aligned bounding boxes. Our m_bbox.h.
 *
 * A box is four fixed-point edges in a fixed order, indexed by the BOX*
 * constants (the original is a plain `fixed_t[4]`).
 */

export const BOXTOP = 0;
export const BOXBOTTOM = 1;
export const BOXLEFT = 2;
export const BOXRIGHT = 3;

/** `[top, bottom, left, right]`: max y, min y, min x, max x, all fixed. */
export type BBox = [top: number, bottom: number, left: number, right: number];

/** An empty box, ready to grow: edges at the far ends of the int32 range. Our `M_ClearBox`. */
export function clearBox(): BBox {
  return [-0x80000000, 0x7fffffff, 0x7fffffff, -0x80000000];
}

/**
 * Grows `box` to take in the point (x, y), fixed. Our `M_AddToBox`.
 *
 * VANILLA QUIRK: `else if`: a point that moves the left edge is never
 * tested against the right, nor the bottom against the top. So the first
 * point into a cleared box sets only left and bottom. Every corner of a
 * closed shape is added twice (it ends one line and starts the next), which
 * is how the right and top get set in the end.
 */
export function addToBox(box: BBox, x: number, y: number): void {
  if (x < box[BOXLEFT]) box[BOXLEFT] = x;
  else if (x > box[BOXRIGHT]) box[BOXRIGHT] = x;
  if (y < box[BOXBOTTOM]) box[BOXBOTTOM] = y;
  else if (y > box[BOXTOP]) box[BOXTOP] = y;
}
