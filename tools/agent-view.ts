/**
 * agent-view: one moment three ways. The picture a player gets, the rays the
 * agent's text is made from, drawn on the automap, and the text.
 *
 *   npx tsx tools/agent-view.ts [wad] [map] [folder]
 *
 * Writes MAP01.png and MAP01-rays.png to the folder (headless/ by default)
 * and prints the text. On the map, a ray's colour says what stops it.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { HeadlessGame } from '../src/agent/HeadlessGame';
import { type End, roomInView } from '../src/agent/view/room';
import { viewText } from '../src/agent/view/view';
import { emptyTicCmd } from '../src/core/game';
import { FRACUNIT } from '../src/core/math';
import { clipFline, drawFline } from '../src/core/render/drawLine';
import { Framebuffer } from '../src/core/render/Framebuffer';
import { createAutomapView, cxmtof, cymtof, drawAutomap, followPlayer, M_ZOOMIN, zoomAutomap } from '../src/core/ui/automap';
import { encodePng } from '../src/platform/node/png';
import { createSession } from '../src/platform/node/Session';
import { resolveWadPath } from '../src/platform/node/wadFile';

const GRAY = 96;
const GREEN = 112;
const BLUE = 200;
const ORANGE = 216;
const YELLOW = 231;

/** Palette numbers. Not the map's own colours: red walls, brown steps, yellow ceilings. */
export const RAY_COLORS: Readonly<Record<End['kind'], number>> = {
  wall: GRAY,
  bars: GRAY,
  door: GREEN,
  switch: GREEN,
  ledge: ORANGE,
  low: ORANGE,
  dark: BLUE,
  hidden: BLUE,
  far: YELLOW,
};

const WIDTH = 480;
const HEIGHT = 480;
/** How much of the map to show at least, in map units. */
const MIN_ACROSS = 500;

/** The automap round the player, big enough to hold their rays, and the rays on it. */
export function drawRays({ game }: HeadlessGame): Framebuffer {
  const fb = new Framebuffer(WIDTH, HEIGHT);
  const level = game.level!;
  const { mo } = game.player!;
  const { rays } = roomInView(game)!;

  const view = createAutomapView(level, WIDTH, HEIGHT);
  const across = Math.max(MIN_ACROSS, ...rays.map(({ end }) => 2.1 * end.at)) * FRACUNIT;
  while (view.w > across && view.scaleMtof < view.maxScaleMtof) zoomAutomap(view, M_ZOOMIN);
  followPlayer(view, mo);
  drawAutomap(fb, level, view, mo);

  const point = (angle: number, distance: number): { x: number; y: number } => ({
    x: cxmtof(view, (mo.x + Math.cos(angle) * distance * FRACUNIT) | 0),
    y: cymtof(view, (mo.y + Math.sin(angle) * distance * FRACUNIT) | 0),
  });
  for (const { bearing, end } of rays) {
    const angle = (mo.angle / 2 ** 32) * 2 * Math.PI + (bearing * Math.PI) / 180;
    const line = clipFline({ a: point(angle, 0), b: point(angle, end.at) }, WIDTH, HEIGHT);
    if (line) drawFline(fb, line, RAY_COLORS[end.kind]);
  }
  return fb;
}

/** The first tic of `map`: writes its picture and its rays to `folder`, and returns its text. */
export function agentView(wad: ArrayBuffer, map: string, folder: string): string {
  mkdirSync(folder, { recursive: true });
  const session = createSession({ wad, map });
  const seen = session.step(emptyTicCmd());
  writeFileSync(join(folder, `${map}.png`), session.screenshot(3));
  writeFileSync(join(folder, `${map}-rays.png`), encodePng(drawRays(session), session.screen().palette, 2));
  return viewText(seen, session.looks);
}

function main([file = 'freedoom2.wad', map = 'MAP01', folder = 'headless']: string[]): void {
  try {
    // Copy into a fresh ArrayBuffer: a Node Buffer may be a window on a pooled one.
    console.log(agentView(new Uint8Array(readFileSync(resolveWadPath(file))).buffer, map.toUpperCase(), folder));
    console.log(`\npictures in ${folder}/`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

// Run only when executed as a script, not when imported by the tests.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
