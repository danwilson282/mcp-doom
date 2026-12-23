// What's on screen while nobody's playing: the title, taking turns with
// other pages. The page half of d_main.c's demo loop.
//
// Between the pages it plays recorded games (`Game#playDemo`), which is why
// vanilla's functions are named after demos. The game plays them: here
// they're only names in the list.
import type { Framebuffer } from '../render/Framebuffer';
import { decodePatch, drawPatch, type Patch } from '../render/patch';
import type { Wad } from '../wad/Wad';

/** A full-screen picture and how many tics it stays (`pagename`, `pagetic`). */
type Page = readonly [lump: string, tics: number];

/** The whole round: pages, and the lumps of the demos between them. */
type Round = readonly (Page | string)[];

const MAPXX_ROUND: Round = [['TITLEPIC', 35 * 11], 'DEMO1', ['CREDIT', 200], 'DEMO2', ['TITLEPIC', 35 * 11], 'DEMO3'];
/** Only the four-episode version has a DEMO4. (It shows CREDIT again for HELP2, too; we don't.) */
const EPISODE_ROUND: Round = [['TITLEPIC', 170], 'DEMO1', ['CREDIT', 200], 'DEMO2', ['HELP2', 200], 'DEMO3', 'DEMO4'];
const PAGE_LUMPS = ['TITLEPIC', 'CREDIT', 'HELP2'];

/** The pages' pictures, by lump name. */
export type TitlePictures = ReadonlyMap<string, Patch>;

/** Loads the pages the WAD has. Throws if it has no title (a PWAD often doesn't). */
export function loadTitlePictures(wad: Wad): TitlePictures {
  const names = PAGE_LUMPS.filter((lump) => lump === 'TITLEPIC' || wad.findLumpIndex(lump) >= 0);
  return new Map(names.map((name) => [name, decodePatch(wad.getLump(name))]));
}

export class Title {
  private round = MAPXX_ROUND;
  /** How far round we are (`demosequence`). */
  private sequence = 0;
  /** The lump of the page showing, or of the last one while a demo plays (`pagename`). */
  page = 'TITLEPIC';
  private pagetic = 0;

  /** From the top. `mapxx`: the WAD's maps are MAPxx, not ExMy. Our `D_StartTitle`. */
  start(mapxx: boolean): void {
    this.round = mapxx ? MAPXX_ROUND : EPISODE_ROUND;
    this.sequence = -1;
    this.next();
  }

  /** One tic. Returns whether this page's time is up. Our `D_PageTicker`. */
  ticker(): boolean {
    return --this.pagetic <= 0;
  }

  /**
   * On to the next thing in the round: a page, which it shows, or a demo,
   * whose lump it returns for the game to play. Our `D_DoAdvanceDemo`.
   */
  next(): string | null {
    this.sequence = (this.sequence + 1) % this.round.length;
    const step = this.round[this.sequence]!;
    if (typeof step === 'string') return step;
    [this.page, this.pagetic] = step;
    return null;
  }

  /** Our `D_PageDrawer`. */
  drawer(fb: Framebuffer, pictures: TitlePictures): void {
    const picture = pictures.get(this.page);
    if (picture) drawPatch(fb, 0, 0, picture);
    else fb.clear(0);
  }
}
