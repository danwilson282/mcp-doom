// Straight lines in the framebuffer: our am_map.c line helpers. The automap
// is the only user in vanilla (walls are drawn as columns, not lines).
import type { Framebuffer } from './Framebuffer';

/** A point in frame (screen) space: whole pixels, y growing downwards (`fpoint_t`). */
export interface FPoint {
  x: number;
  y: number;
}

/** A line in frame space, from a to b (`fline_t`). */
export interface FLine {
  a: FPoint;
  b: FPoint;
}

/**
 * Draws a line from a to b inclusive with Bresenham's algorithm. Our
 * `AM_drawFline` (am_map.c).
 *
 * The idea: step one pixel at a time along the *major* axis (the longer of
 * dx and dy). `d` is a running error term, how far the true line has drifted
 * from the pixel row (or column) we're on, scaled up by 2·dx so it stays an
 * integer. When it goes non-negative, step once along the minor axis too and
 * take that drift back off. Only adds and compares in the loop: no slope, no
 * division, no rounding.
 *
 * Both ends must already be on the frame: clip first (`clipFline`). Like
 * vanilla, a line that isn't is silently not drawn (vanilla counted these in
 * a debug variable), so a clipping bug can never write outside the screen.
 */
export function drawFline(fb: Framebuffer, line: FLine, color: number): void {
  const { a, b } = line;
  if (!onFrame(fb, a) || !onFrame(fb, b)) return;

  const dx = b.x - a.x;
  const ax = 2 * Math.abs(dx);
  const sx = dx < 0 ? -1 : 1;
  const dy = b.y - a.y;
  const ay = 2 * Math.abs(dy);
  const sy = dy < 0 ? -1 : 1;

  let x = a.x;
  let y = a.y;
  if (ax > ay) {
    // Mostly horizontal: one pixel per x.
    let d = ay - ax / 2; // ax is even, so this stays an integer
    for (;;) {
      fb.setPixel(x, y, color); // PUTDOT
      if (x === b.x) return;
      if (d >= 0) {
        y += sy;
        d -= ax;
      }
      x += sx;
      d += ay;
    }
  } else {
    // Mostly vertical (or a single dot): one pixel per y.
    let d = ax - ay / 2;
    for (;;) {
      fb.setPixel(x, y, color);
      if (y === b.y) return;
      if (d >= 0) {
        x += sx;
        d -= ay;
      }
      y += sy;
      d += ax;
    }
  }
}

function onFrame(fb: Framebuffer, p: FPoint): boolean {
  return p.x >= 0 && p.x < fb.width && p.y >= 0 && p.y < fb.height;
}

// Outcode bits (am_map.c's LEFT/RIGHT/BOTTOM/TOP): which edges a point is beyond.
export const LEFT = 1;
export const RIGHT = 2;
export const BOTTOM = 4;
export const TOP = 8;

/**
 * Where (x, y) lies relative to a w×h frame, as a 4-bit code: 0 means on the
 * frame. vanilla's `DOOUTCODE` macro.
 */
export function outcode(x: number, y: number, w: number, h: number): number {
  let oc = 0;
  if (y < 0) oc |= TOP;
  else if (y >= h) oc |= BOTTOM;
  if (x < 0) oc |= LEFT;
  else if (x >= w) oc |= RIGHT;
  return oc;
}

/**
 * Cohen–Sutherland: cuts a line down to the part on a w×h frame, or returns
 * null if none of it is. The frame-space half of `AM_clipMline` (am_map.c).
 *
 * Each pass: if both ends share an outcode bit, they're beyond the same edge,
 * so the whole line is (reject). Otherwise pick an end that's outside, move
 * it to where the line crosses one of its edges, and recompute its code.
 * Each pass fixes at least one bit, so it ends in at most four.
 */
export function clipFline(line: FLine, w: number, h: number): FLine | null {
  let a = line.a;
  let b = line.b;
  let codeA = outcode(a.x, a.y, w, h);
  let codeB = outcode(b.x, b.y, w, h);
  if (codeA & codeB) return null;

  while (codeA | codeB) {
    const outside = codeA || codeB;
    // The crossing point, by similar triangles. Integer division truncating
    // toward zero, as C's `/` on ints.
    let p: FPoint;
    if (outside & TOP) {
      p = { x: a.x + idiv((b.x - a.x) * a.y, a.y - b.y), y: 0 };
    } else if (outside & BOTTOM) {
      // VANILLA QUIRK: x is where the line crosses y = h, but the point is
      // put at y = h - 1, so it can sit a fraction of a pixel off the line.
      p ={ x: a.x + idiv((b.x - a.x) * (a.y - h), a.y - b.y), y: h - 1 };
    } else if (outside & RIGHT) {
      p = { x: w - 1, y: a.y + idiv((b.y - a.y) * (w - 1 - a.x), b.x - a.x) };
    } else {
      p = { x: 0, y: a.y + idiv((b.y - a.y) * -a.x, b.x - a.x) };
    }

    if (outside === codeA) {
      a = p;
      codeA = outcode(a.x, a.y, w, h);
    } else {
      b = p;
      codeB = outcode(b.x, b.y, w, h);
    }
    if (codeA & codeB) return null; // the clipped line missed the frame (it passed a corner)
  }
  return { a, b };
}

/** C's integer `/`: truncates toward zero. */
function idiv(n: number, d: number): number {
  return Math.trunc(n / d);
}
