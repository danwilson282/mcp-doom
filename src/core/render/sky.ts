// The sky. Our r_sky.c (R_InitSkyMap, skyflatnum, skytexture), plus the
// sky choice from g_game.c (G_DoLoadLevel).
//
// A level has no sky geometry. A sector whose ceiling flat is F_SKY1 has
// the sky for a ceiling, and the sky is a backdrop infinitely far away:
// walking never moves it, only turning does. So each screen column shows
// the column of the sky texture in the direction it looks, and nothing
// else (no distance, no light) matters.
import { FRACUNIT } from '../math/fixed';
import type { Textures } from './textures';

/** The flat name that means "sky here" (vanilla's `SKYFLATNAME`, r_sky.h). Its pixels are never drawn. */
export const SKYFLATNAME = 'F_SKY1';

/**
 * BAM angle → sky texture column: keep the top 10 bits, so a full turn is
 * 1024 columns. Sky textures are 256 wide, so the picture repeats 4 times
 * round the circle (r_sky.h).
 */
export const ANGLETOSKYSHIFT = 22;

/** The sky texture row at eye level (row `centery`): 100, whatever the view height. Vanilla's `skytexturemid` (`R_InitSkyMap`). */
export const SKYTEXTUREMID = 100 * FRACUNIT;

/**
 * The sky texture column a screen column sees: the facing plus the column's
 * offset (`xtoviewangle[x]`), shifted down to 0..1023. The caller wraps it
 * into the texture (`R_GetColumn`'s `& widthmask`). The angle line of the
 * sky branch of `R_DrawPlanes` (r_plane.c).
 */
export function skyColumn(viewangle: number, xangle = 0): number {
  return ((viewangle + xangle) >>> 0) >>> ANGLETOSKYSHIFT;
}

/**
 * The sky texture a map has. Doom II style `MAPxx` maps: SKY1 for 1–11,
 * SKY2 for 12–20, SKY3 for 21 on. `ExMy` maps: SKYx for episode x. Anything
 * else gets SKY1. The sky choice in `G_DoLoadLevel` (g_game.c), from the map
 * name instead of `gamemode`, `gameepisode` and `gamemap`.
 */
export function skyTextureName(map: string): string {
  const name = map.toUpperCase();
  const mapxx = /^MAP(\d\d)$/.exec(name);
  if (mapxx) {
    const n = Number(mapxx[1]);
    return n < 12 ? 'SKY1' : n < 21 ? 'SKY2' : 'SKY3';
  }
  const exmy = /^E([1-4])M\d$/.exec(name);
  return exmy ? `SKY${exmy[1]}` : 'SKY1';
}

/**
 * The map's sky as a texture number, or −1 if the WAD has no such texture
 * (vanilla's `R_TextureNumForName` quits instead). What `G_DoLoadLevel`
 * stores in `skytexture`.
 */
export function skyTextureNum(textures: Pick<Textures, 'checkNumForName'>, map: string): number {
  return textures.checkNumForName(skyTextureName(map));
}
