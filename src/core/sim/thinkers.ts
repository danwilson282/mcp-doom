// The thinker list: everything that acts once a tic. Our p_tick.c
// (thinkercap, P_InitThinkers, P_AddThinker, P_RemoveThinker,
// P_RunThinkers).
//
// Vanilla's `thinker_t` is a struct with prev/next links and a function
// pointer, embedded as the first field of each mobj, door, light, …; "this
// thinker is a mobj" is a C cast. Ours is a base class, and `think()` is the
// function pointer.

/**
 * Something that acts once a tic: a map object, and later a door, a lift, a
 * flickering light. Subclasses override `think`. The links belong to the
 * list: don't touch them.
 */
export class Thinker {
  prev: Thinker = this;
  next: Thinker = this;
  /**
   * Marked for removal: vanilla sets the function pointer to -1. The thinker
   * stays linked until the next run reaches it and unlinks it.
   */
  removed = false;

  /** One tic of behaviour. The base thinker does nothing (vanilla's NULL function). */
  think(): void {}
}

/**
 * A ring of thinkers around a sentinel, the `thinkercap`: the cap's `next` is
 * the first thinker and its `prev` the last, so adding at the end and
 * unlinking anywhere are a few link writes, with no searching and no
 * special case for an empty list.
 */
export class ThinkerList implements Iterable<Thinker> {
  private readonly cap = new Thinker();

  /** Empties the list, for a new level. Our `P_InitThinkers`. */
  clear(): void {
    this.cap.prev = this.cap.next = this.cap;
  }

  /** Adds `thinker` at the end. Our `P_AddThinker`. */
  add(thinker: Thinker): void {
    const last = this.cap.prev;
    last.next = thinker;
    thinker.prev = last;
    thinker.next = this.cap;
    this.cap.prev = thinker;
    thinker.removed = false;
  }

  /**
   * Marks `thinker` for removal; the next `run` unlinks it when it gets to
   * it. Our `P_RemoveThinker`. Deferred so that a thinker can remove itself,
   * or one ahead of it, in the middle of a run without breaking the walk.
   */
  remove(thinker: Thinker): void {
    thinker.removed = true;
  }

  /**
   * One tic: every thinker in order. A marked one is unlinked instead of
   * thinking. Our `P_RunThinkers`.
   *
   * A thinker added during the run goes on the end, so it runs this tic too.
   */
  run(): void {
    for (let t = this.cap.next; t !== this.cap; t = t.next) {
      if (t.removed) {
        t.next.prev = t.prev;
        t.prev.next = t.next;
        // VANILLA QUIRK: vanilla frees the thinker here and then reads its
        // `next` anyway (Z_Free leaves the bytes alone). Ours keeps its links
        // too, which is how the loop's `t = t.next` carries on.
      } else {
        t.think();
      }
    }
  }

  /** The live thinkers, in order (marked ones skipped). */
  *[Symbol.iterator](): Iterator<Thinker> {
    for (let t = this.cap.next; t !== this.cap; t = t.next) if (!t.removed) yield t;
  }

  /** How many live thinkers there are. Counts them: for tests and overlays, not every tic. */
  get size(): number {
    let n = 0;
    for (const _ of this) n++;
    return n;
  }
}
