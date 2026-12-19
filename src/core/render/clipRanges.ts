// Occlusion, one column interval at a time. Our `solidsegs` list and
// R_ClearClipSegs / R_ClipSolidWallSegment (r_bsp.c).
//
// Walls arrive nearest first (the BSP walk), so the first solid wall to
// reach a column is the one you see there. The list remembers which
// columns solid walls have claimed; a later wall draws only into the gaps.

/** Screen columns `first..last` (both included) that solid walls already cover. Vanilla's `cliprange_t`. */
export interface ClipRange {
  first: number;
  last: number;
}

/** Called with each run of columns a wall may draw into: `x1..x2`, both included. */
export type DrawColumns = (x1: number, x2: number) => void;

/** Far enough off either side of the screen that no real column reaches it. */
const SENTINEL = 0x7fffffff;

/**
 * The columns covered by solid walls so far this frame, as a sorted list of
 * non-touching ranges, with a sentinel range at each end: one ending at
 * column −1, one starting at `viewwidth`. The sentinels mean every search
 * finds a range without checking for the end of the list.
 */
export class ClipRanges {
  private ranges: ClipRange[] = [];

  constructor(readonly viewwidth: number) {
    this.clear();
  }

  /** Nothing covered: the start of a frame. Our `R_ClearClipSegs`. */
  clear(): void {
    this.ranges = [
      { first: -SENTINEL, last: -1 },
      { first: this.viewwidth, last: SENTINEL },
    ];
  }

  /** Every column covered: the sentinels have merged into one range. */
  isFull(): boolean {
    return this.ranges.length === 1;
  }

  /** The covered columns, clipped to the screen (the sentinels' off-screen parts left out). */
  covered(): ClipRange[] {
    return this.ranges
      .map((r) => ({ first: Math.max(r.first, 0), last: Math.min(r.last, this.viewwidth - 1) }))
      .filter((r) => r.first <= r.last);
  }

  /**
   * A solid (one-sided) wall covering columns `first..last`: calls `draw`
   * for each run of those columns not yet covered, left to right, then
   * marks them all covered. Our `R_ClipSolidWallSegment`.
   */
  clipSolid(first: number, last: number, draw: DrawColumns): void {
    const r = this.ranges;
    // The first range that reaches (or touches) the wall's left end. `- 1`
    // so a range ending just left of the wall counts: they'll merge.
    let s = 0;
    while (r[s]!.last < first - 1) s++;
    const start = r[s]!;

    if (first < start.first) {
      if (last < start.first - 1) {
        // Entirely in the gap before `start`, not even touching it: draw it
        // all, and it becomes a range of its own.
        draw(first, last);
        r.splice(s, 0, { first, last });
        return;
      }
      // Pokes out to the left of `start`: draw that part, grow `start` left.
      draw(first, start.first - 1);
      start.first = first;
    }

    // Wholly inside `start` now? Then nothing else to draw.
    if (last <= start.last) return;

    // Walk right: draw each gap between ranges the wall reaches, until a
    // range runs past the wall's end, or the wall ends in a gap.
    let next = s;
    while (last >= r[next + 1]!.first - 1) {
      draw(r[next]!.last + 1, r[next + 1]!.first - 1);
      next++;
      if (last <= r[next]!.last) {
        // Ends inside range `next`: `start` swallows everything up to it.
        start.last = r[next]!.last;
        r.splice(s + 1, next - s);
        return;
      }
    }
    // Ends in a gap: draw up to the wall's end, and `start` grows to it.
    draw(r[next]!.last + 1, last);
    start.last = last;
    // The ranges it bridged are inside `start` now (vanilla's `crunch`).
    r.splice(s + 1, next - s);
  }

  /**
   * A two-sided line (a window onto the next sector) covering columns
   * `first..last`: calls `draw` for the same uncovered runs `clipSolid`
   * would, but marks nothing covered, because you can see past it. Our
   * `R_ClipPassWallSegment`.
   */
  clipPass(first: number, last: number, draw: DrawColumns): void {
    const r = this.ranges;
    let s = 0;
    while (r[s]!.last < first - 1) s++;
    const start = r[s]!;

    if (first < start.first) {
      if (last < start.first - 1) {
        draw(first, last); // entirely in one gap
        return;
      }
      draw(first, start.first - 1);
    }
    if (last <= start.last) return;

    let next = s;
    while (last >= r[next + 1]!.first - 1) {
      draw(r[next]!.last + 1, r[next + 1]!.first - 1);
      next++;
      if (last <= r[next]!.last) return;
    }
    draw(r[next]!.last + 1, last);
  }

  /**
   * Are columns `first..last` all inside one covered range? Then nothing
   * there can be seen. The last step of `R_CheckBBox` (r_bsp.c), which uses
   * it to skip whole halves of the map.
   */
  covers(first: number, last: number): boolean {
    const r = this.ranges;
    // The first range that reaches the run's right end (the right sentinel always does).
    let s = 0;
    while (r[s]!.last < last) s++;
    return first >= r[s]!.first && last <= r[s]!.last;
  }
}
