// The menus: what's in them, moving about, and drawing them. Our m_menu.c.
//
// Not built: loading and saving games, the help screens, the sound volumes
// and low detail (every other column, for slow machines). Their items are
// left out, not dead.
import type { SfxName } from '../audio/sounds';
import { type Skill, sk_medium, sk_nightmare, SKILLS } from '../game/skill';
import type { Framebuffer } from '../render/Framebuffer';
import { decodePatch, drawPatch, type Patch } from '../render/patch';
import type { Wad } from '../wad/Wad';
import type { KeyEvent } from './events';
import { drawText, type Font, loadFont, textWidth } from './font';
import { MAX_SCREENBLOCKS, MAX_SENSITIVITY, MIN_SCREENBLOCKS, type Options } from './options';

/** Rows from one item to the next. */
const LINEHEIGHT = 16;
/** Where the skull is, from the item it's beside. */
const SKULLXOFF = -32;
const SKULLYOFF = -5;
/** Tics between the skull's two pictures. */
const SKULLTICS = 8;

/** The questions with a yes or no answer, in our words. */
export const QUIT_MESSAGE = 'are you sure you want to quit\nto the title screen?\n\npress y or n.';
export const ENDGAME_MESSAGE = 'are you sure you want to end the game?\n\npress y or n.';
export const NIGHTMARE_MESSAGE = 'are you sure? this skill level\nisn\'t meant to be fair.\n\npress y or n.';

/** What the menus ask of the game. */
export interface MenuHost {
  /** The numbers of the episodes there are to choose from, or none if the WAD's maps are one long run (MAPxx). */
  episodes(): readonly number[];
  /** Start a new game, at the first map of `episode` (1 with no episodes). */
  newGame(skill: Skill, episode: number): void;
  /** Leave the game. A browser page can't exit to DOS, so it's back to the title. */
  quit(): void;
  /** The settings the options menu shows and changes. */
  readonly options: Options;
  /** Whether a game is on (`usergame`), so there's one to end. */
  playing(): boolean;
  /** Stop the game: back to the title. */
  endGame(): void;
  /** Turn the messages off, or back on, and say so. */
  toggleMessages(): void;
  /** Make a noise. */
  startSound(sfx: SfxName): void;
}

export type MenuId = 'main' | 'episode' | 'skill' | 'options';

interface MenuItem {
  /** Its picture. */
  readonly lump: string;
  /** The key that jumps to it (`alphaKey`). */
  readonly key: string;
  /** What Enter does (`routine`), given which item it is. */
  readonly choose: (menu: Menu, item: number) => void;
  /** For a slider, what left (−1) and right (1) do. Enter counts as right. */
  readonly slide?: (options: Options, step: -1 | 1) => void;
}

/** One menu (`menu_t`): only data, so one responder and one drawer do for all of them. */
interface MenuDef {
  /** Its items. The episode menu's depend on the WAD. A null is a row the cursor skips. */
  readonly items: (host: MenuHost) => readonly (MenuItem | null)[];
  /** The menu Backspace goes to, or null for the first. */
  readonly prev: (host: MenuHost) => MenuId | null;
  /** Its headings: a picture and where it goes. */
  readonly titles: readonly (readonly [x: number, y: number, lump: string])[];
  /** Where the first item goes. */
  readonly x: number;
  readonly y: number;
  /** The item the cursor starts on. */
  readonly start: number;
  /** Anything else it shows. */
  readonly draw?: (options: Options, draw: DrawLump) => void;
}

/** Draws the picture with this name, if there is one. */
type DrawLump = (x: number, y: number, lump: string) => void;

const hasEpisodes = (host: MenuHost): boolean => host.episodes().length > 0;

const MAIN_ITEMS: readonly MenuItem[] = [
  { lump: 'M_NGAME', key: 'n', choose: (menu) => menu.newGame() },
  { lump: 'M_OPTION', key: 'o', choose: (menu) => menu.optionsMenu() },
  { lump: 'M_QUITG', key: 'q', choose: (menu) => menu.quitGame() },
];

const SKILL_ITEMS: readonly MenuItem[] = [
  ['M_JKILL', 'i'],
  ['M_ROUGH', 'h'],
  ['M_HURT', 'h'],
  ['M_ULTRA', 'u'],
  ['M_NMARE', 'n'],
].map(([lump, key]) => ({ lump: lump!, key: key!, choose: (menu, item) => menu.chooseSkill(SKILLS[item]!) }));

/** A slider's item: stepping its value between two limits. */
function slider(lump: string, key: string, name: 'screenblocks' | 'mouseSensitivity', min: number, max: number): MenuItem {
  const slide = (options: Options, step: -1 | 1): void => {
    options[name] = Math.max(min, Math.min(max, options[name] + step));
  };
  return { lump, key, choose: (menu) => slide(menu.options, 1), slide };
}

/** Each slider is drawn in the empty row under its item. */
const OPTIONS_ITEMS: readonly (MenuItem | null)[] = [
  { lump: 'M_ENDGAM', key: 'e', choose: (menu) => menu.endGame() },
  { lump: 'M_MESSG', key: 'm', choose: (menu) => menu.toggleMessages() },
  slider('M_SCRNSZ', 's', 'screenblocks', MIN_SCREENBLOCKS, MAX_SCREENBLOCKS), // M_SizeDisplay
  null,
  slider('M_MSENS', 'm', 'mouseSensitivity', 0, MAX_SENSITIVITY), // M_ChangeSensitivity
  null,
];
const OPTIONS_X = 60;
const OPTIONS_Y = 37;

/** Our `M_DrawOptions`. */
function drawOptions(options: Options, draw: DrawLump): void {
  draw(OPTIONS_X + 120, OPTIONS_Y + LINEHEIGHT, options.showMessages ? 'M_MSGON' : 'M_MSGOFF');
  drawThermo(draw, OPTIONS_X, OPTIONS_Y + LINEHEIGHT * 3, MAX_SCREENBLOCKS - MIN_SCREENBLOCKS + 1, options.screenblocks - MIN_SCREENBLOCKS);
  drawThermo(draw, OPTIONS_X, OPTIONS_Y + LINEHEIGHT * 5, MAX_SENSITIVITY + 1, options.mouseSensitivity);
}

/** A slider: an end, a piece for each of `width` steps, the other end, and a knob on step `dot`. Our `M_DrawThermo`. */
function drawThermo(draw: DrawLump, x: number, y: number, width: number, dot: number): void {
  draw(x, y, 'M_THERML');
  for (let i = 0; i < width; i++) draw(x + 8 + i * 8, y, 'M_THERMM');
  draw(x + 8 + width * 8, y, 'M_THERMR');
  draw(x + 8 + dot * 8, y, 'M_THERMO');
}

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
  // OptionsDef
  options: {
    items: () => OPTIONS_ITEMS,
    prev: () => 'main',
    titles: [[108, 15, 'M_OPTTTL']],
    x: OPTIONS_X,
    y: OPTIONS_Y,
    start: 0,
    draw: drawOptions,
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

const LUMPS = [
  ...['M_DOOM', 'M_NGAME', 'M_OPTION', 'M_QUITG', 'M_SKULL1', 'M_SKULL2'],
  ...['M_NEWG', 'M_SKILL', 'M_JKILL', 'M_ROUGH', 'M_HURT', 'M_ULTRA', 'M_NMARE'],
  ...['M_OPTTTL', 'M_ENDGAM', 'M_MESSG', 'M_MSGON', 'M_MSGOFF', 'M_SCRNSZ', 'M_MSENS'],
  ...['M_THERML', 'M_THERMM', 'M_THERMR', 'M_THERMO'],
];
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
  private readonly lastOn: Record<MenuId, number> = { main: MENUS.main.start, episode: MENUS.episode.start, skill: MENUS.skill.start, options: MENUS.options.start };
  /** The episode chosen, while the skill is (`epi`). */
  private episode = 1;
  /** Which skull shows, and the tics until the other does (`whichSkull`, `skullAnimCounter`). */
  private whichSkull = 0;
  private skullAnimCounter = 10;

  constructor(private readonly host: MenuHost) {}

  private sound(sfx: SfxName): void {
    this.host.startSound(sfx);
  }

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
      this.sound('swtchx');
      return true;
    }

    if (!this.active) {
      if (key !== 'escape') return false;
      this.open();
      this.sound('swtchn');
      return true;
    }

    const items = MENUS[this.current].items(this.host);
    switch (key) {
      case 'down':
        do this.itemOn = (this.itemOn + 1) % items.length;
        while (!items[this.itemOn]);
        this.sound('pstop');
        return true;
      case 'up':
        do this.itemOn = (this.itemOn + items.length - 1) % items.length;
        while (!items[this.itemOn]);
        this.sound('pstop');
        return true;
      case 'left':
      case 'right': {
        const { slide } = items[this.itemOn]!;
        if (!slide) return true;
        this.sound('stnmov');
        slide(this.options, key === 'left' ? -1 : 1);
        return true;
      }
      case 'enter': {
        const item = items[this.itemOn]!;
        this.lastOn[this.current] = this.itemOn;
        item.choose(this, this.itemOn);
        this.sound(item.slide ? 'stnmov' : 'pistol');
        return true;
      }
      case 'escape':
        this.lastOn[this.current] = this.itemOn;
        this.close();
        this.sound('swtchx');
        return true;
      case 'backspace': {
        this.lastOn[this.current] = this.itemOn;
        const prev = MENUS[this.current].prev(this.host);
        if (prev) {
          this.goTo(prev);
          this.sound('swtchn');
        }
        return true;
      }
      default: {
        // The next item below with this letter, or the first from the top.
        let found = items.findIndex((item, i) => i > this.itemOn && item?.key === key);
        if (found < 0) found = items.findIndex((item) => item?.key === key);
        if (found < 0) return false;
        this.itemOn = found;
        this.sound('pstop');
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
    const draw: DrawLump = (x, y, lump) => {
      const patch = patches.get(lump);
      if (patch) drawPatch(fb, x, y, patch);
    };
    const { titles, items, x, y, draw: drawExtra } = MENUS[this.current];
    for (const [tx, ty, lump] of titles) draw(tx, ty, lump);
    items(this.host).forEach((item, i) => item && draw(x, y + i * LINEHEIGHT, item.lump));
    drawExtra?.(this.options, draw);
    draw(x + SKULLXOFF, y + SKULLYOFF + this.itemOn * LINEHEIGHT, this.whichSkull ? 'M_SKULL2' : 'M_SKULL1');
  }

  /** Our `M_SetupNextMenu`. */
  private goTo(menu: MenuId): void {
    this.current = menu;
    this.itemOn = this.lastOn[menu];
  }

  // --- What the items do ---

  get options(): Options {
    return this.host.options;
  }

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

  /** Our `M_Options`. */
  optionsMenu(): void {
    this.goTo('options');
  }

  /** Our `M_EndGame`. Nothing to end on the title: just a grunt. */
  endGame(): void {
    if (this.host.playing()) this.startMessage(ENDGAME_MESSAGE, () => this.host.endGame());
    else this.sound('oof');
  }

  /** Our `M_ChangeMessages`. */
  toggleMessages(): void {
    this.host.toggleMessages();
  }

  /** Our `M_QuitDOOM`, but doing what `M_EndGame` does. */
  quitGame(): void {
    this.startMessage(QUIT_MESSAGE, () => this.host.quit());
  }
}
