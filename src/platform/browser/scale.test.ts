import { describe, expect, it } from '@jest/globals';
import { fitCanvas } from './scale';

describe('fitCanvas', () => {
  it('picks the largest whole scale that fits 320×240 (4:3, 1.2 pixel aspect)', () => {
    // 1600×1200 is exactly 5× 320×240.
    expect(fitCanvas(1600, 1200, 1)).toEqual({ scale: 5, cssWidth: 1600, cssHeight: 1200 });
    // 1280×800: width allows 4×, height only 3× (240 × 3 = 720).
    expect(fitCanvas(1280, 800, 1)).toEqual({ scale: 3, cssWidth: 960, cssHeight: 720 });
  });

  it('never goes below 1×, even in a tiny window', () => {
    expect(fitCanvas(100, 100, 1)).toEqual({ scale: 1, cssWidth: 320, cssHeight: 240 });
  });

  it('scales in device pixels, so a Retina screen gets a whole number of real pixels', () => {
    // 1280×800 CSS px at 2× DPR is 2560×1600 device px → 6×, i.e. 1920×1440 device = 960×720 CSS.
    expect(fitCanvas(1280, 800, 2)).toEqual({ scale: 6, cssWidth: 960, cssHeight: 720 });
  });
});
