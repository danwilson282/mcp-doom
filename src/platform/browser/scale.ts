import { SCREENHEIGHT, SCREENWIDTH } from '../../core/render/Framebuffer';

/**
 * The original 320×200 was shown on 4:3 monitors, so each pixel was 1.2×
 * taller than wide: on screen the image is 320×240.
 */
export const ASPECT_HEIGHT = (SCREENHEIGHT * 6) / 5; // 240

export interface CanvasFit {
  /** Whole-number scale factor, in device pixels. */
  scale: number;
  /** Size to give the canvas element, in CSS pixels. */
  cssWidth: number;
  cssHeight: number;
}

/**
 * The largest whole-number scale at which a 320×240 image fits the viewport.
 * Whole numbers keep every source pixel the same size (with
 * `image-rendering: pixelated`, no blur). The scale is chosen in DEVICE pixels,
 * so a 2× (Retina) screen gets a whole number of real pixels per source pixel.
 */
export function fitCanvas(viewWidth: number, viewHeight: number, devicePixelRatio: number): CanvasFit {
  const scale = Math.max(
    1,
    Math.floor(Math.min((viewWidth * devicePixelRatio) / SCREENWIDTH, (viewHeight * devicePixelRatio) / ASPECT_HEIGHT)),
  );
  return {
    scale,
    cssWidth: (SCREENWIDTH * scale) / devicePixelRatio,
    cssHeight: (ASPECT_HEIGHT * scale) / devicePixelRatio,
  };
}
