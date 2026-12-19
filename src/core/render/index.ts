/**
 * core/render: the software renderer. Our `R_` modules (r_main.c, r_bsp.c,
 * r_segs.c, r_plane.c, r_things.c, r_draw.c, r_data.c, r_sky.c) plus the
 * patch-drawing helpers from v_video.c.
 *
 * Will own: walking the BSP front to back, projecting and clipping walls,
 * visplanes for floors and ceilings, sprites, and composing textures. Writes
 * a Uint8Array(320 * 200) of palette indices.
 *
 * Reads level and sim state; never modifies it (the frame never changes the world).
 *
 * Built in: Lessons 11 (the framebuffer) and 16–31.
 */

export { Framebuffer, fnv1a, SCREENHEIGHT, SCREENWIDTH } from './Framebuffer';
export { drawTestPattern, TEST_PATTERN_HASH } from './testPattern';
