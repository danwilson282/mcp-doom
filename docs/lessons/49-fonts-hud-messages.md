# Lesson 49: Fonts & HUD messages

**Goal:** Draw text with the WAD's font and show pickup and status messages.
**Branch:** lesson/49-fonts-hud-messages · **Date:** 2026-12-23

## Observable outcome

Walk over an item on MAP01 and "PICKED UP A …" appears in red letters at the top left. Four seconds later it's gone. On the automap, the level's name is at the bottom left.

An e2e spec (`npm run test:e2e -- hud`) plays it in Node and in the browser and saves screenshots.

## In plain English

Until now the game has been silent: you walk over a box, it vanishes, and you have to guess what it was. This lesson gives it a voice, one line of text at the top of the screen. The computer it was made for had no fonts it could use in this kind of picture, so the game brings its own: a small picture of every letter, like a set of rubber stamps. To write a sentence you press the stamps down one after another, moving right by each one's width. A kitchen timer then wipes the line off after four seconds.

## Key concepts

- **Bitmap font**: each character is a little picture (a patch, Lesson 14) in the WAD, named after its character code: `STCFN065` is "A".
- **Proportional spacing**: letters have different widths ("I" is 6 pixels, "M" is 9), so where a letter goes depends on all the ones before it.
- **Capitals only**: the font stops at `_` (95), just before the small letters. Text is turned into capitals as it's drawn.
- **HUD** ("heads-up display"): what's drawn over the view, as if on the inside of a visor.
- **Mailbox**: the sim leaves a sentence in `player.message`; the HUD collects it, empties the box and starts its timer.

## The problem

In mode 13h the PC gives you 64,000 bytes and nothing else: no text, no fonts. The letters have to be drawn like everything else, and the engine already had a routine that draws a picture from the WAD. So a font is just 63 more pictures.

Small letters would have been 26 more pictures to draw, load and keep in a 4 MB machine, for a few lines of text that look fine in capitals.

## The idea

```mermaid
flowchart LR
  P["touchSpecialThing,<br/>locked doors, cheats"] -- "player.message" --> T["Hud#ticker<br/>once a tic"]
  T -- "message, 140 tics" --> D["Hud#drawer<br/>once a frame"]
  F["loadFont<br/>STCFN033 to STCFN095"] --> D
  D -- "drawText" --> FB["framebuffer"]
```

```mermaid
stateDiagram-v2
  [*] --> Blank
  Blank --> Showing: a message is waiting<br/>counter = 140
  Showing --> Showing: another arrives<br/>it replaces the first, counter = 140
  Showing --> Blank: counter reaches 0
  Showing --> Blank: a level starts
```

How `drawText` lays out "HI !" (each letter's width, and 4 for a space):

```
x:   0       7      13   17   21
     |   H   |  I   | sp | !  |
     |   7   |  6   | 4  | 4  |
```

## Plan

- [x] `loadFont`, `textWidth`, `drawText`
- [x] Every pickup's message
- [x] `Hud`: the message and its timer, run by `Game`
- [x] The map title on the automap
- [x] The shell, an e2e spec with hashes and screenshots

## What we built

### `src/core/ui/font.ts`: the rubber stamps (tests: `font.test.ts`)

Loads the letters and presses them onto the screen. `loadFont` reads 63 lumps, `STCFN033` ("!") to `STCFN095` ("_"). `drawText` walks along the sentence:

```ts
if (at + glyph.width > fb.width) break;
drawPatch(fb, at, y, glyph);
at += glyph.width;
```

There's no wrapping: a line that's too long is cut at the last letter that fits. `textWidth` does the same walk without drawing. That's all centring needs: `x = (320 - textWidth(font, text)) >> 1`. Nothing is centred on the HUD, but the menus will be (Lesson 51).

### `src/core/ui/hud.ts`: the message and its timer (tests: `hud.test.ts`)

Decides what's on the line, and for how long. `ticker` runs once a tic:

```ts
if (this.counter && !--this.counter) this.message = null;
if (player.message) {
  this.message = player.message;
  player.message = null;
  this.counter = HU_MSGTIMEOUT;
}
```

It's a toast notification with room for one. The timer counts tics, not milliseconds, so it stops when the game is paused, and a replay shows the same text on the same frame.

`drawer` puts the message at the top left and, on the automap, the title at the bottom left.

### `src/core/sim/interaction.ts`: what each item says (tests: `interaction.test.ts`)

A table of 36 sentences by item, `PICKUP_MESSAGES`. `touchSpecialThing` leaves the right one in `player.message` when an item is taken. The sim knows nothing about fonts, screens or timers.

### `src/core/game/Game.ts`: who runs it (tests: `Game.test.ts`)

`Game` owns a `Hud` and ticks it after the level, as `G_Ticker` does. So a message shows in the very tic you touch the item. An agent playing without a screen can read `game.hud.message` too.

### `src/platform/browser/main.ts`: drawing it (tests: `e2e/hud.spec.ts`)

Loads the font with the rest of the WAD, and calls `hud.drawer` last, over the 3D view or the automap. `?hud=0` turns it off. Eleven older specs use that, because they compare the screen with core's drawing of the view alone.

## Gotchas & vanilla quirks

- **It doesn't fade.** The message is there for 140 tics, then it isn't.
- **The last message wins.** Take two items in one tic and only the second is announced: `player.message` holds one sentence.
- **The countdown runs before the mailbox is read.** The other way round, a message would lose a tic and show for 139.
- **VANILLA QUIRK: "Picked up a medikit that you REALLY need!" can't appear.** The original checks for health under 25 *after* adding 25. We leave it out.
- **A key you already have says nothing**, though it still disappears and flashes the screen.
- **No map names.** The original's title goes on to name the map, from a list inside the program. Those names belong to the commercial game's maps and would be wrong for Freedoom's, so ours is "level 1" or "E1M1". Freedoom keeps its own names in a `DEHACKED` lump, a patch format the original never read, and neither do we.
- **The font has a few extra characters** in Freedoom (`STCFN096`, `STCFN121` and up). The original stops at 95, and so do we.
- **Two spaces after "chainsaw!"** are in the original's text, and we keep them.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/ui/font.ts#loadFont` | the `STCFN%.3d` loop in `HU_Init` (hu_stuff.c) |
| `src/core/ui/font.ts#drawText` | `HUlib_drawTextLine` (hu_lib.c) |
| `src/core/ui/font.ts#textWidth` | `M_StringWidth` (m_menu.c) |
| `src/core/ui/hud.ts#Hud.start` | `HU_Start` (hu_stuff.c) |
| `src/core/ui/hud.ts#Hud.ticker` | `HU_Ticker` (hu_stuff.c) |
| `src/core/ui/hud.ts#Hud.drawer` | `HU_Drawer` (hu_stuff.c) |
| `src/core/sim/interaction.ts` (`PICKUP_MESSAGES`) | the `GOT…` strings (d_englsh.h) and `P_TouchSpecialThing` (p_inter.c) |

## Try it

```
npm test -- src/core/ui/font src/core/ui/hud
npm run test:e2e -- hud
```

Or play it: `npm run dev`, open `/?paused=1&view=3d&map=MAP01`, and in the console:

```js
__mcpDoom.setPlayer(-120, -928, 0x80000000); __mcpDoom.resume()
```

Hold the up arrow for a moment to walk onto the two armour bonuses. Press V to go round the views to the automap and see the title.

The message, on the last of its 140 tics:

![PICKED UP AN ARMOR BONUS, in red at the top left](img/49-hud-last-tic.png)

One tic later:

![The same view with no text](img/49-hud-gone.png)

The automap's title:

![LEVEL 1 at the bottom left of the automap](img/49-hud-automap.png)

## Quiz (optional)

1. Why does the sim leave a sentence in `player.message` instead of calling the HUD to draw it?

<details><summary>Answer</summary>The sim shouldn't know there's a screen. It runs the same in a test, in a replay or for an agent with no display. The HUD collects the sentence when it's ready, and decides how to show it and for how long.</details>

2. Why does the message's timer count tics, not real time?

<details><summary>Answer</summary>Core has no clock, and it must give the same result for the same inputs. In tics, frame 500 of a replay always has the same text on it. It also pauses with the game.</details>

3. You pick up a clip, then a shotgun two seconds later. What do you see, and when does the text go?

<details><summary>Answer</summary>The clip's message for two seconds, then the shotgun's in its place for a full four. A new message replaces the old one and sets the counter back to 140.</details>

4. To centre a line you need `textWidth`. Why not just multiply the number of letters by 8?

<details><summary>Answer</summary>The letters aren't all as wide as each other: "I" is 6 and "M" is 9, and a space is 4. Multiplying would put lines of narrow or wide letters visibly off centre.</details>

5. What would the player see if a map's author put small letters in the font as `STCFN097` to `STCFN122`?

<details><summary>Answer</summary>No difference. Text is turned into capitals before the picture is looked up, and the loader stops at 95, so those lumps are never read.</details>

## Further reading

- Doom Wiki: *Heads-up display*, *STCFN*, *Picture format*.
- linuxdoom-1.10: `hu_stuff.c`, `hu_lib.c`, `d_englsh.h`, `m_menu.c` (`M_StringWidth`, `M_WriteText`).
