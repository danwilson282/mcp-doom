// How big the pictures are that an agent can ask for. A model reads a
// picture in squares and pays for each: for Claude, about a token per
// 28 × 28 pixels. That makes these about 96 tokens, 24, and 96.

/** The small screenshot is this many times smaller each way: 160 × 100. */
export const SMALL = 2;

/** The map. */
export const MAP_PICTURE = { width: 320, height: 200 } as const;

/** Room left round what's on the map, in pixels, so that nothing touches the edge. */
export const MAP_MARGIN = 8;
