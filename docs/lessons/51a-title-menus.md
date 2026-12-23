# Lesson 51a: The title screen & menus

**Goal:** The game boots to a title screen, with a menu to start a new game at any skill or quit back to the title.
**Branch:** lesson/51a-title-menus · **Date:** 2026-12-23

## Observable outcome

Run `npm run dev` and open the page with nothing after the address. You get the title picture, not a level. Press any key for the menu, choose New Game and a skill, and you're playing.

An e2e spec (`npm run test:e2e -- menu`) does the same with real key presses, checks every frame against core's and saves screenshots.

## In plain English

Until now the engine dropped you straight into a level, like a DVD with no menu. This lesson adds the front of house: a title picture while nobody's playing, and a menu to start from. The harder half is deciding who a key press is for. The up arrow walks you forward in the game, but moves the cursor in a menu, and it mustn't do both. So each press is offered to a queue of listeners, front to back, and the first one that wants it keeps it. Without that, choosing a skill would also fire your gun.

## Key concepts

- **Menu as data**: a menu is a list of items, a position and the menu it came from. One small piece of code runs all of them.
- **Responder**: something that's offered a key press and says whether it took it.
- **Responder chain**: the responders in order. The first to say yes ends it, like `stopPropagation()` in the DOM.
- **Deferred start**: the menu doesn't start a game. It leaves a note, and the next tic starts it, when nothing else is halfway through running.
- **Attract mode**: what an arcade machine does when nobody's playing. The title takes turns with other pages.

## The problem

In 1993 there was no toolkit to call: DOS gave a program the keyboard and the screen, and nothing else. A menu had to be drawn by hand, in the same 320×200 pixels as the game. The words are pictures in the WAD, so they could have a drawn style and the menu code needs no layout: each item is one picture, 16 pixels under the last.

## The idea

Who gets a key press:

```mermaid
flowchart LR
  K["key down"] --> M{"menu open,<br/>or Escape?"}
  M -- "takes it" --> X["done"]
  M -- no --> T{"title showing?"}
  T -- "any key opens the menu" --> X
  T -- no --> H{"HUD:<br/>Enter?"}
  H -- "last message again" --> X
  H -- no --> A{"automap keys,<br/>Tab?"}
  A -- "takes it" --> X
  A -- no --> G["held game keys,<br/>read by the next TicCmd"]
```

The menus, and how you move between them:

```mermaid
stateDiagram-v2
  [*] --> Closed
  Closed --> Main: Escape, or any key on the title
  Main --> Episode: New Game (ExMy WADs)
  Main --> Skill: New Game (MAPxx WADs)
  Episode --> Skill: choose
  Skill --> Closed: choose, game starts next tic
  Skill --> Message: Nightmare
  Main --> Message: Quit
  Message --> Closed: y does it, n or Escape doesn't
  Skill --> Episode: Backspace
  Skill --> Main: Backspace
  Episode --> Main: Backspace
  Main --> Closed: Escape
```

## Plan

- [x] The menu: moving, choosing, going back, messages
- [x] Drawing it
- [x] The title's pages
- [x] `Game`: the responder chain, the title state, a deferred new game, and the menu pausing play
- [x] The shell: boot to the title, keys through the chain, Tab; the e2e spec

## What we built

**`src/core/ui/events.ts`**: what a key press looks like to core: `{ type: 'keydown', key: 'enter' }`. The browser's `KeyboardEvent` stops at the platform (`toKeyEvent` in `input.ts`), so core still knows nothing about the DOM.

**`src/core/ui/menu.ts`** (tests: `menu.test.ts`): the menus. Each is a row of data:

```ts
main: { items: () => MAIN_ITEMS, prev: () => null, titles: [[94, 2, 'M_DOOM']], x: 97, y: 64, start: 0 },
```

and an item is a picture, a shortcut letter and what Enter does:

```ts
{ lump: 'M_NGAME', key: 'n', choose: (menu) => menu.newGame() },
```

`Menu#responder` moves about in any of them, and `Menu#drawer` draws any of them, so a new menu needs no new code for either. The menu can't start a game itself. It asks its `MenuHost`, a three-function interface that `Game` provides, which is why its tests need no level.

**`src/core/ui/title.ts`** (tests: `title.test.ts`): the title, taking turns with the credits. Each page has a time in tics.

**`src/core/game/Game.ts`** (tests: `Game.test.ts`): where it all meets. The responder chain is short:

```ts
if (this.menu.responder(event)) return true;
if (this.gamestate === 'demoscreen') { … this.menu.open(); return true; }
return this.gamestate === 'level' && this.hud.responder(event);
```

`deferInitNew` leaves the note that a game should start, and the next `tick` acts on it. The level's own tic moved into `levelTicker`, which is skipped while a menu is open. That one `if` is the whole pause.

**`src/core/ui/hud.ts`** (tests: `hud.test.ts`): Enter shows the last message again.

**`src/platform/browser/main.ts`** (test: `e2e/menu.spec.ts`): starts at the title, and offers each key to `game.responder` before anything else. The automap and the held game keys come after, because the platform owns those. Tab now opens and closes the automap.

## Gotchas & vanilla quirks

- **Releases are never taken.** If you're holding the up arrow when the menu opens, the game still has to hear you let go, or you'd be walking when it closes.
- **A held key repeats in a browser.** One long press of Enter would go New Game, skill, start. The shell ignores repeats for the menu.
- **A menu doesn't take keys it doesn't know.** They carry on to the game, as in the original. It's harmless, since the level is waiting.
- **The level always gets its first tic**, even with a menu open. The original needs it to work out how high the player's eyes are.
- **The face and the message timer keep going** while you're paused. Only the level stops.
- **The words are the WAD's, the shortcuts are the program's.** Freedoom's "Extreme Carnage" is still on U, for the commercial game's name. For episodes we use 1 to 4 instead of letters.
- **Quit goes to the title**, since a page can't exit to DOS. The questions are in our own words.
- **Left out:** load, save and the help screens. Options are Lesson 51b.
- **`?map=` or `?view=` skips the title.** The older specs rely on that, and it's handy for getting straight to a level.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/ui/menu.ts#MENUS` | `MainDef`, `EpiDef`, `NewDef` (m_menu.c) |
| `src/core/ui/menu.ts#Menu.responder` | `M_Responder` (m_menu.c) |
| `src/core/ui/menu.ts#Menu.ticker`, `drawer` | `M_Ticker`, `M_Drawer` (m_menu.c) |
| `src/core/ui/title.ts#Title` | `D_StartTitle`, `D_PageTicker`, `D_DoAdvanceDemo` (d_main.c) |
| `src/core/game/Game.ts#responder` | `D_ProcessEvents` (d_main.c), `G_Responder` (g_game.c) |
| `src/core/game/Game.ts#deferInitNew` | `G_DeferedInitNew`, `G_DoNewGame` (g_game.c) |

## Try it

```
npm run dev                  # http://localhost:5173/ boots to the title
npm test -- menu title Game  # moving about, the pages, who gets a key
npm run test:e2e -- menu     # real key presses, every frame checked against core
```

The title:

![The title picture](img/51a-title.png)

Any key opens the menu:

![New Game and Quit Game, with a skull beside the first](img/51a-main-menu.png)

The skill menu, one below where it starts:

![Five skill levels, the skull on the fourth](img/51a-skill-menu.png)

The hardest one asks first:

![Are you sure? This skill level isn't meant to be fair. Press y or n.](img/51a-nightmare.png)

Escape during play. The level waits behind it:

![The main menu over MAP01](img/51a-paused.png)

Quit asks as well:

![Are you sure you want to quit to the title screen? Press y or n.](img/51a-quit.png)

`?wad=freedoom1.wad` has episodes, so there's a menu more:

![Four episodes to choose from](img/51a-episode-menu.png)

## Quiz (optional)

1. Why is the menu first in the responder chain, and what would go wrong if the game keys came first?
   <details><summary>Answer</summary>The menu is what you're looking at, so it should get first refusal. With the game first, the up arrow would be taken as "walk forward" and the skull would never move.</details>
2. Choosing a skill doesn't start the level there and then. Why wait for the next tic?
   <details><summary>Answer</summary>Starting a game throws away the level, its monsters and its player. A key press can arrive at any moment, perhaps when something is still using them. At the start of a tic nothing is half done. Exits and restarts work the same way.</details>
3. What would happen if the menu also took key releases?
   <details><summary>Answer</summary>Hold forward, open the menu, let go: the game would never hear the release. When the menu closed you'd walk forward with no key pressed, until you tapped it again.</details>
4. The menus are tables of data. What would adding another one take?
   <details><summary>Answer</summary>A new row: its items, where it goes and which menu it came from, plus a function for anything new that an item does. Moving, wrapping, going back and drawing already work for any table.</details>
5. An agent that plays through TicCmds never sees the menu. Is that a problem?
   <details><summary>Answer</summary>No. The menu isn't part of the game's rules. A headless runner calls `initNew(skill, map)` directly, and as nothing opens a menu, nothing pauses.</details>

## Further reading

- Doom Wiki: *Menu*, *Demo* (the title loop).
- linuxdoom-1.10: `m_menu.c`, `d_main.c`.
