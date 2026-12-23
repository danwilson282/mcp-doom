// What's on screen while nobody's playing: the title, taking turns with
// other pages. The page half of d_main.c's demo loop.
//
// Vanilla plays a recorded game between the pages (Lesson 57), which is why
// its functions are named after demos.
import type { Framebuffer } from '../render/Framebuffer';
import { decodePatch, drawPatch, type Patch } from '../render/patch';
import type { Wad } from '../wad/Wad';

/** A full-screen picture and how many tics it stays (`pagename`, `pagetic`). */
type Page = readonly [lump: string, tics: number];

const MAPXX_PAGES: readonly Page[] = [
  ['TITLEPIC', 35 * 11],
  ['CREDIT', 200],
];
const EPISODE_PAGES: readonly Page[] = [
  ['TITLEPIC', 170],
  ['CREDIT', 200],
  ['HELP2', 200],
];

/** The pages' pictures, by lump name. */
export type TitlePictures = ReadonlyMap<string, Patch>;

/** Loads the pages the WAD has. Throws if it has no title (a PWAD often doesn't). */
export function loadTitlePictures(wad: Wad): TitlePictures {
  const names = EPISODE_PAGES.map(([lump]) => lump).filter((lump) => lump === 'TITLEPIC' || wad.findLumpIndex(lump) >= 0);
  return new Map(names.map((name) => [name, decodePatch(wad.getLump(name))]));
}

export class Title {
  private pages = MAPXX_PAGES;
  /** Which page shows (`demosequence`). */
  private sequence = 0;
  private pagetic = 0;

  /** From the top. `mapxx`: the WAD's maps are MAPxx, not ExMy. Our `D_StartTitle`. */
  start(mapxx: boolean): void {
    this.pages = mapxx ? MAPXX_PAGES : EPISODE_PAGES;
    this.show(0);
  }

  /** The lump of the page showing. */
  get page(): string {
    return this.pages[this.sequence]![0];
  }

  /** One tic: on to the next page when this one's time is up. Our `D_PageTicker`. */
  ticker(): void {
    if (--this.pagetic <= 0) this.show((this.sequence + 1) % this.pages.length);
  }

  /** Our `D_DoAdvanceDemo`. */
  private show(sequence: number): void {
    this.sequence = sequence;
    this.pagetic = this.pages[sequence]![1];
  }

  /** Our `D_PageDrawer`. */
  drawer(fb: Framebuffer, pictures: TitlePictures): void {
    const picture = pictures.get(this.page);
    if (picture) drawPatch(fb, 0, 0, picture);
    else fb.clear(0);
  }
}
