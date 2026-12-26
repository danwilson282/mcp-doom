// The melt between two pictures of any size and colours. The game's own
// (`Wipe`, core/ui/wipe.ts) works on its 320 by 200 screen and 256 colours,
// and the title picture has far more of both. How the strips fall is the same.

/** Something to draw, the size of the canvas it's going on. */
type Picture = HTMLCanvasElement;

/** Draws the melt from `from` to `to` on `ctx`. `fallen` is how far each strip is, out of `height`: see `Melt`. */
export function drawMelt(ctx: CanvasRenderingContext2D, from: Picture, to: Picture, fallen: readonly number[], height: number): void {
  const { width, height: full } = ctx.canvas;
  const strip = width / fallen.length;
  fallen.forEach((rows, i) => {
    const x = i * strip;
    const top = Math.round((Math.max(0, rows) * full) / height);
    if (top > 0) ctx.drawImage(to, x, 0, strip, top, x, 0, strip, top);
    if (top < full) ctx.drawImage(from, x, 0, strip, full - top, x, top, strip, full - top);
  });
}

/** Where to draw a picture so that all of it shows, as big as fits, in the middle. */
export function contain(width: number, height: number, across: number, down: number): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(across / width, down / height);
  const [w, h] = [Math.round(width * scale), Math.round(height * scale)];
  return { x: Math.round((across - w) / 2), y: Math.round((down - h) / 2), width: w, height: h };
}
