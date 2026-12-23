// The end of an episode, and the breaks in the story between some MAPxx
// levels: a text that types itself out, then a picture. Our f_finale.c.
//
// The words are our own: the original's are part of the commercial game.
//
// Not built: the parade of monsters after MAP30 (`F_StartCast`), and the
// letters that are shot at the end of episode 3's picture (END0–END6).
import { FLATSIZE, tileFlat } from '../render/flats';
import { type Framebuffer, SCREENWIDTH } from '../render/Framebuffer';
import { decodePatch, drawPatch, type Patch } from '../render/patch';
import type { Wad } from '../wad/Wad';
import { drawText, type Font, loadFont } from './font';

/** Tics per letter, and how long the finished text stays before the picture (f_finale.c). */
const TEXTSPEED = 3;
const TEXTWAIT = 250;
/** Tics before the first letter starts, and before a button is listened to. */
const TEXTDELAY = 10;
const SKIPDELAY = 50;

/** Where the text goes, and the distance between its lines. */
const TEXT_X = 10;
const TEXT_Y = 10;
const LINEHEIGHT = 11;

export interface Story {
  /** The floor tile behind the text (`finaleflat`). */
  readonly flat: string;
  readonly text: string;
  /**
   * The picture that follows, which ends an episode, or null for a MAPxx
   * level's text, which waits for a button. `PFUB` is the two-screen one.
   */
  readonly picture: string | null;
}

const lines = (...text: string[]): string => text.join('\n');

/** The text after each map that has one. */
const STORIES: Readonly<Record<string, Story>> = {
  E1M8: {
    flat: 'FLOOR4_8',
    picture: 'CREDIT',
    text: lines(
      'The last of the guards goes down, and',
      'for the first time today it is quiet.',
      '',
      'You came here to find out why the',
      'base stopped answering. Now you know.',
      'Something opened a door, and nobody',
      'was left to close it.',
      '',
      'The gate at the end of the hall is',
      'still humming. Whatever comes through',
      'next will come from the other side.',
      '',
      'You could wait for it here.',
      'You reload, and step in.',
    ),
  },
  E2M8: {
    flat: 'SFLR6_1',
    picture: 'VICTORY2',
    text: lines(
      'It was the size of a house, and it',
      'fell like one.',
      '',
      'With the machine silent, the walls',
      'have stopped moving. You can see out',
      'at last, and wish you could not.',
      '',
      'There is no base out there, and no',
      'sky you know. This whole place was',
      'brought across, and you with it.',
      '',
      'There is only one way home, and it',
      'goes down.',
    ),
  },
  E3M8: {
    flat: 'MFLR8_4',
    picture: 'PFUB',
    text: lines(
      'The thing that gave the orders has',
      'given its last.',
      '',
      'Behind it is a door, a plain one,',
      'with daylight under it. You had',
      'forgotten that light could be that',
      'colour.',
      '',
      'You open it on a green hill and a',
      'blue sky, and for a moment you think',
      'that it is over.',
      '',
      'Then you smell the smoke.',
    ),
  },
  E4M8: {
    flat: 'MFLR8_3',
    picture: 'ENDPIC',
    text: lines(
      'They followed you home, and that was',
      'their mistake.',
      '',
      'You knew the streets and they did not.',
      'One by one the fires are going out,',
      'and people are coming up from the',
      'cellars to see who is left.',
      '',
      'Somebody hands you a cup of tea.',
      '',
      'You put the shotgun where you can',
      'reach it, and sit down.',
    ),
  },
  MAP06: {
    flat: 'SLIME16',
    picture: null,
    text: lines(
      'The pumps are dead and the lower',
      'levels are flooding. Nothing will be',
      'coming up that way again.',
      '',
      'The maps on the wall show a road out',
      'to the west. Somebody has crossed out',
      'every building along it but one.',
      '',
      'That will be where they are.',
    ),
  },
  MAP11: {
    flat: 'RROCK14',
    picture: null,
    text: lines(
      'From the roof you can see the city,',
      'or what they have made of it.',
      '',
      'The lights are on. That is the worst',
      'part. Something down there is keeping',
      'the lights on.',
      '',
      'You take the stairs.',
    ),
  },
  MAP20: {
    flat: 'RROCK07',
    picture: null,
    text: lines(
      'The streets are empty now. They have',
      'not run away. They have gone home, by',
      'the same road they came in on, and',
      'left it open behind them.',
      '',
      'It would be a pity to waste it.',
    ),
  },
  MAP30: {
    flat: 'RROCK17',
    picture: null,
    text: lines(
      'It screams for a long time, and then',
      'it stops, and so does everything else.',
      '',
      'The road is closing. You can hear it',
      'fold up behind you as you run, one',
      'mile after another.',
      '',
      'You come out into rain. Real rain, on',
      'a real street. You stand in it until',
      'you are soaked.',
      '',
      'It is finished.',
    ),
  },
  MAP15: {
    flat: 'RROCK13',
    picture: null,
    text: lines(
      'This door was not on any of the maps.',
      '',
      'The dust on the floor has not been',
      'walked on for years. There is a light',
      'at the far end, and music, very faint.',
      '',
      'You were never here.',
    ),
  },
  MAP31: {
    flat: 'RROCK19',
    picture: null,
    text: lines(
      'You found the secret, and then you',
      'found the secret behind it.',
      '',
      'There is nothing after this one.',
      'Probably.',
    ),
  },
};

/** The maps whose text only comes by their secret exit. */
const SECRET_ONLY = ['MAP15', 'MAP31'];

/** The text after `map`, or null if it has none. The switch in `G_WorldDone` (g_game.c), and the one in `F_StartFinale`. */
export function storyAfter(map: string, secret: boolean): Story | null {
  if (SECRET_ONLY.includes(map) && !secret) return null;
  return STORIES[map] ?? null;
}

/** What the finale is drawn with. */
export interface FinaleGraphics {
  readonly font: Font;
  /** The tiles and pictures the WAD has, by name. */
  readonly flats: ReadonlyMap<string, Uint8Array>;
  readonly pictures: ReadonlyMap<string, Patch>;
}

/** Loads the finale's pictures. Throws if the WAD has no font (a PWAD often doesn't); anything else it lacks is drawn black. */
export function loadFinale(wad: Wad): FinaleGraphics {
  const has = (name: string): boolean => wad.findLumpIndex(name) >= 0;
  const flats = Object.values(STORIES).map(({ flat }) => flat).filter(has);
  const pictures = new Map(['CREDIT', 'VICTORY2', 'PFUB1', 'PFUB2', 'ENDPIC'].filter(has).map((name) => [name, decodePatch(wad.getLump(name))]));
  // Before there was an episode 4, the first one ended with a help page.
  if (!has('E4M1') && has('HELP2')) pictures.set('CREDIT', decodePatch(wad.getLump('HELP2')));
  return {
    font: loadFont(wad),
    flats: new Map(flats.map((name) => [name, wad.getLump(name).subarray(0, FLATSIZE)])),
    pictures,
  };
}

export class Finale {
  /** Which half shows (`finalestage`). */
  stage: 'text' | 'picture' = 'text';
  private story: Story = { flat: '', text: '', picture: null };
  /** Tics this half has been showing (`finalecount`). */
  private count = 0;

  /** Our `F_StartFinale`. */
  start(story: Story): void {
    this.story = story;
    this.stage = 'text';
    this.count = 0;
  }

  /**
   * One tic; `pressed` if any button is down. Returns 'picture' on the tic
   * the picture takes over, 'done' when a MAPxx level's text has been
   * dismissed, or null. Our `F_Ticker`.
   *
   * VANILLA QUIRK: an episode's text can't be hurried, and its picture never
   * ends. The way out is the menu.
   */
  ticker(pressed: boolean): 'picture' | 'done' | null {
    const { picture, text } = this.story;
    if (picture === null && this.count > SKIPDELAY && pressed) return 'done';
    this.count++;
    if (picture === null || this.stage === 'picture' || this.count <= text.length * TEXTSPEED + TEXTWAIT) return null;
    this.stage = 'picture';
    this.count = 0;
    return 'picture';
  }

  /** The text typed so far. */
  get shown(): string {
    return this.story.text.slice(0, Math.max(0, Math.trunc((this.count - TEXTDELAY) / TEXTSPEED)));
  }

  /** Our `F_Drawer`. */
  drawer(fb: Framebuffer, graphics: FinaleGraphics): void {
    if (this.stage === 'text') {
      // F_TextWrite
      const flat = graphics.flats.get(this.story.flat);
      if (flat) tileFlat(fb, flat, fb.height);
      else fb.clear(0);
      this.shown.split('\n').forEach((line, i) => drawText(fb, graphics.font, TEXT_X, TEXT_Y + i * LINEHEIGHT, line));
      return;
    }
    fb.clear(0); // under a picture the WAD lacks
    if (this.story.picture === 'PFUB') this.drawScroll(fb, graphics);
    else drawAt(fb, 0, graphics.pictures.get(this.story.picture ?? ''));
  }

  /** Episode 3's picture: a view over the second of two screens, sliding along to the first. Our `F_BunnyScroll`. */
  private drawScroll(fb: Framebuffer, { pictures }: FinaleGraphics): void {
    const scrolled = Math.max(0, Math.min(SCREENWIDTH, SCREENWIDTH - Math.trunc((this.count - 230) / 2)));
    drawAt(fb, -scrolled, pictures.get('PFUB1'));
    drawAt(fb, SCREENWIDTH - scrolled, pictures.get('PFUB2'));
  }
}

function drawAt(fb: Framebuffer, x: number, picture: Patch | undefined): void {
  if (picture) drawPatch(fb, x, 0, picture);
}
