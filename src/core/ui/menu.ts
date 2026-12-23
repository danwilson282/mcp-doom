// The menus: what's in them, moving about, and drawing them. Our m_menu.c.
//
// Not built: loading and saving games, the help screens, and the options
// page (Lesson 51b). Their items are left out, not dead.
import { type Skill, sk_medium, sk_nightmare, SKILLS } from '../game/skill';
import type { Framebuffer } from '../render/Framebuffer';
import { decodePatch, drawPatch, type Patch } from '../render/patch';
import type { Wad } from '../wad/Wad';
import type { KeyEvent } from './events';
import { drawText, type Font, loadFont, textWidth } from './font';

/** Rows from one item to the next. */
const LINEHEIGHT = 16;
/** Where the skull is, from the item it's beside. */
const SKULLXOFF = -32;
const SKULLYOFF = -5;
/** Tics between the skull's two pictures. */
const SKULLTICS = 8;

/** The questions with a yes or no answer, in our words. */
export const QUIT_MESSAGE = 'are you sure you want to quit\nto the title screen?\n\npress y or n.';
export const NIGHTMARE_MESSAGE = 'are you sure? this skill level\nisn\'t meant to be fair.\n\npress y or n.';

/** What the menus ask of the game. */
export interface MenuHost {
  /** The numbers of the episodes there are to choose from, or none if the WAD's maps are one long run (MAPxx). */
  episodes(): readonly number[];
  /** Start a new game, at the first map of `episode` (1 with no episodes). */
  newGame(skill: Skill, episode: number): void;
  /** Leave the game. A browser page can't exit to DOS, so it's back to the title. */
  quit(): void;
}

export type MenuId = 'main' | 'episode' | 'skill';

interface MenuItem {
  /** Its picture. */
  readonly lump: string;
  /** The key that jumps to it (`alphaKey`). */
  readonly key: string;
  /** What Enter does (`routine`), given which item it is. */
  readonly choose: (menu: Menu, item: number) => void;
}

/** One menu (`menu_t`): only data, so one responder and one drawer do for all of them. */
interface MenuDef {
  /** Its items. The episode menu's depend on the WAD. */
  readonly items: (host: MenuHost) => readonly MenuItem[];
  /** The menu Backspace goes to, or null for the first. */
  readonly prev: (host: MenuHost) => MenuId | null;
  /** Its headings: a picture and where it goes. */
  readonly titles: readonly (readonly [x: number, y: number, lump: string])[];
  /** Where the first item goes. */
  readonly x: number;
  readonly y: number;
  /** The item the cursor starts on. */
  readonly start: number;
}

const hasEpisodes = (host: MenuHost): boolean => host.episodes().length > 0;

const MAIN_ITEMS: readonly MenuItem[] = [
  { lump: 'M_NGAME', key: 'n', choose: (menu) => menu.newGame() },
  { lump: 'M_QUITG', key: 'q', choose: (menu) => menu.quitGame() },
];

const SKILL_ITEMS: readonly MenuItem[] = [
  ['M_JKILL', 'i'],
  ['M_ROUGH', 'h'],
  ['M_HURT', 'h'],
  ['M_ULTRA', 'u'],
  ['M_NMARE', 'n'],
].map(([lump, key]) => ({ lump: lump!, key: key!, choose: (menu, item) => menu.chooseSkill(SKILLS[item]!) }));

const MENUS: Readonly<Record<MenuId, MenuDef>> = {
  // MainDef
  main: { items: () => MAIN_ITEMS, prev: () => null, titles: [[94, 2, 'M_DOOM']], x: 97, y: 64, start: 0 },
  // EpiDef. Not vanilla: digits jump to the episodes, not the first letters of the commercial game's names for them.
  episode: {
    items: (host) => host.episodes().map((n) => ({ lump: `M_EPI${n}`, key: String(n), choose: (menu) => menu.chooseEpisode(n) })),
    prev: () => 'main',
    titles: [[54, 38, 'M_EPISOD']],
    x: 48,
    y: 63,
    start: 0,
  },
  // NewDef
  skill: {
    items: () => SKILL_ITEMS,
    prev: (host) => (hasEpisodes(host) ? 'episode' : 'main'),
    titles: [
      [96, 14, 'M_NEWG'],
      [54, 38, 'M_SKILL'],
    ],
    x: 48,
    y: 63,
    start: sk_medium,
  },
};

const LUMPS = ['M_DOOM', 'M_NGAME', 'M_QUITG', 'M_NEWG', 'M_SKILL', 'M_JKILL', 'M_ROUGH', 'M_HURT', 'M_ULTRA', 'M_NMARE', 'M_SKULL1', 'M_SKULL2'];
const EPISODE_LUMPS = ['M_EPISOD', 'M_EPI1', 'M_EPI2', 'M_EPI3', 'M_EPI4'];

export interface MenuGraphics {
  readonly patches: ReadonlyMap<string, Patch>;
  /** For the messages. */
  readonly font: Font;
}

/** Loads the menus' pictures. Throws if the WAD lacks one that every game has (a PWAD often does). */
export function loadMenuGraphics(wad: Wad): MenuGraphics {
  const names = [...LUMPS, ...EPISODE_LUMPS.filter((name) => wad.findLumpIndex(name) >= 0)];
  return { patches: new Map(names.map((name) => [name, decodePatch(wad.getLump(name))])), font: loadFont(wad) };
}

export class Menu {
  /** Whether a menu or a message is up (`menuactive`): the game waits meanwhile. */
  active = false;
  /** The menu showing, or that was last (`currentMenu`). */
  current: MenuId = 'main';
  /** The item the skull is beside. */
  itemOn = 0;
  /** The question showing instead of the menu, or null (`messageString`). */
  message: string | null = null;
  /** What to do on yes (`messageRoutine`). */
  private onYes: () => void = () => {};
  /** Where the cursor was when each menu was left (`lastOn`). */
  private readonly lastOn: Record<MenuId, number> = { main: MENUS.main.start, episode: MENUS.episode.start, skill: MENUS.skill.start };
  /** The episode chosen, while the skill is (`epi`). */
  private episode = 1;
  /** Which skull shows, and the tics until the other does (`whichSkull`, `skullAnimCounter`). */
  private whichSkull = 0;
  private skullAnimCounter = 10;

  constructor(private readonly host: MenuHost) {}

  /** Opens the main menu, unless one is open. Our `M_StartControlPanel`. */
  open(): void {
    if (this.active) return;
    this.active = true;
    this.goTo('main');
  }

  /** Our `M_ClearMenus`. */
  close(): void {
    this.active = false;
    this.message = null;
  }

  /** Puts a question up instead of the menu; `onYes` runs if the answer is y. Our `M_StartMessage`. */
  startMessage(text: string, onYes: () => void): void {
    this.message = text;
    this.onYes = onYes;
    this.active = true;
  }

  /**
   * Offers the menu a key. Returns whether it took it, so nothing else sees
   * it. Our `M_Responder`.
   *
   * Keys that mean nothing here aren't taken, so they do reach the game,
   * as in vanilla; the game is waiting, so it doesn't matter. Nor are key
   * releases: a key held when the menu opened must still come up.
   */
  responder({ type, key }: KeyEvent): boolean {
    if (type !== 'keydown') return false;

    // Take care of any messages that need input.
    if (this.message !== null) {
      if (!['y', 'n', ' ', 'escape'].includes(key)) return false;
      const { onYes } = this;
      this.close(); // whatever the answer, the menu goes too
      if (key === 'y') onYes();
      return true;
    }

    if (!this.active) {
      if (key !== 'escape') return false;
      this.open();
      return true;
    }

    const items = MENUS[this.current].items(this.host);
    switch (key) {
      case 'down':
        this.itemOn = (this.itemOn + 1) % items.length;
        return true;
      case 'up':
        this.itemOn = (this.itemOn + items.length - 1) % items.length;
        return true;
      case 'enter':
        this.lastOn[this.current] = this.itemOn;
        items[this.itemOn]!.choose(this, this.itemOn);
        return true;
      case 'escape':
        this.lastOn[this.current] = this.itemOn;
        this.close();
        return true;
      case 'backspace': {
        this.lastOn[this.current] = this.itemOn;
        const prev = MENUS[this.current].prev(this.host);
        if (prev) this.goTo(prev);
        return true;
      }
      default: {
        // The next item below with this letter, or the first from the top.
        let found = items.findIndex((item, i) => i > this.itemOn && item.key === key);
        if (found < 0) found = items.findIndex((item) => item.key === key);
        if (found < 0) return false;
        this.itemOn = found;
        return true;
      }
    }
  }

  /** One tic: blinks the skull. Our `M_Ticker`. */
  ticker(): void {
    if (--this.skullAnimCounter <= 0) {
      this.whichSkull ^= 1;
      this.skullAnimCounter = SKULLTICS;
    }
  }

  /** Draws the menu, or the question, over whatever is on screen. Our `M_Drawer`. */
  drawer(fb: Framebuffer, { patches, font }: MenuGraphics): void {
    if (!this.active) return;
    if (this.message !== null) {
      const lines = this.message.split('\n');
      let y = 100 - Math.trunc((lines.length * font.height) / 2);
      for (const line of lines) {
        drawText(fb, font, 160 - Math.trunc(textWidth(font, line) / 2), y, line);
        y += font.height;
      }
      return;
    }
    const draw = (x: number, y: number, lump: string): void => {
      const patch = patches.get(lump);
      if (patch) drawPatch(fb, x, y, patch);
    };
    const { titles, items, x, y } = MENUS[this.current];
    for (const [tx, ty, lump] of titles) draw(tx, ty, lump);
    items(this.host).forEach((item, i) => draw(x, y + i * LINEHEIGHT, item.lump));
    draw(x + SKULLXOFF, y + SKULLYOFF + this.itemOn * LINEHEIGHT, this.whichSkull ? 'M_SKULL2' : 'M_SKULL1');
  }

  /** Our `M_SetupNextMenu`. */
  private goTo(menu: MenuId): void {
    this.current = menu;
    this.itemOn = this.lastOn[menu];
  }

  // --- What the items do ---

  /** Our `M_NewGame`. */
  newGame(): void {
    this.episode = 1;
    this.goTo(hasEpisodes(this.host) ? 'episode' : 'skill');
  }

  /** Our `M_Episode`. */
  chooseEpisode(episode: number): void {
    this.episode = episode;
    this.goTo('skill');
  }

  /** Our `M_ChooseSkill`, and `M_VerifyNightmare`. */
  chooseSkill(skill: Skill): void {
    const { episode } = this;
    if (skill === sk_nightmare) this.startMessage(NIGHTMARE_MESSAGE, () => this.host.newGame(skill, episode));
    else {
      this.close();
      this.host.newGame(skill, episode);
    }
  }

  /** Our `M_QuitDOOM`, but doing what `M_EndGame` does. */
  quitGame(): void {
    this.startMessage(QUIT_MESSAGE, () => this.host.quit());
  }
}
