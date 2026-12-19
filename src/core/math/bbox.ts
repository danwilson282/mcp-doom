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
