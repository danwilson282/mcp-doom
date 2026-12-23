# Lesson 51b: The options menu

**Goal:** An options page: screen size, mouse sensitivity, messages on or off, and end game.
**Branch:** lesson/51b-options-menu · **Date:** 2026-12-23

## Observable outcome

In a level, press Escape and choose Options. Move the Screen Size slider and the view shrinks behind the menu, with a stone border round it, or grows to fill the whole screen. Click the view to use the mouse, and the sensitivity slider changes how fast it turns you.

`npm run test:e2e -- options mouse` does both with real input.

## In plain English

A car lets you move the seat and the mirrors before you drive off. This is that page for the game. Two of its settings needed something new behind them. The view could only be one size, so it has to learn to draw smaller, in the middle of the screen, with something nice round the edge. And the game had never listened to the mouse, so there was nothing to be sensitive about.

## Key concepts

- **View window**: the part of the screen the 3D view is drawn in. Everything outside it is border or status bar.
- **Projection tables**: sums worked out in advance for one view size, such as which direction each column looks in. A new size needs new ones.
- **Subview**: the same pixels, counted from a different corner. The renderer draws at (0, 0) and it comes out in the middle of the screen.
- **Sensitivity**: a multiplier on how far the mouse moved.
- **Pointer lock**: the browser hides the cursor and reports only movement, so you can keep turning without reaching the edge of the page.

## The problem

Screen size wasn't a matter of taste in 1993. A 386 couldn't draw the full view fast enough, and the cost goes with the number of pixels. Size 5, for instance, is 160×80: under a quarter of the default view. Shrinking the picture was how you bought speed, and the stone border made it look deliberate.

## The idea

A mouse movement on its way to becoming a turn:

```mermaid
flowchart LR
  B["browser events<br/>many per tic"] --> A["MouseInput<br/>adds them up"]
  A -- "once a tic" --> S["scaleMouse<br/>× (sensitivity + 5) / 10"]
  S --> C["TicCmdBuilder<br/>sideways: turn<br/>forwards: walk"]
  K["keys held"] --> C
  C --> T["TicCmd"]
```

A change of size:

```mermaid
sequenceDiagram
  participant M as Menu
  participant O as Options
  participant R as render()
  participant V as Renderer
  M->>O: screenblocks = 8
  Note over M,O: nothing is redrawn yet
  R->>O: how big?
  R->>V: resized(initViewTables(256, 128))
  R->>R: draw the border
  R->>V: renderFrame into fb.subview(32, 20)
  R->>R: status bar, messages, menu
```

The sizes, in blocks of 32 columns:

```
blocks   3      4       5       6       7        8        9        10       11
view   96x48  128x64  160x80  192x96  224x112  256x128  288x144  320x168  320x200
                                                                 default  no status bar
```

## Plan

- [x] The options menu: sliders, a toggle, rows the cursor skips
- [x] Messages off, and the message that says so
- [x] A smaller view: its place, its border, the renderer's tables
- [x] The mouse: sensitivity and the TicCmd
- [x] The shell: pointer lock, resizing; the e2e specs

## What we built

**`src/core/ui/options.ts`**: the settings, three plain values. `Game#options` holds them.

**`src/core/ui/menu.ts`** (tests: `menu.test.ts`): the options page is one more row in the table of menus. Two things are new for all of them. An item may have a `slide`, which left and right call, and a row may be `null`, which the cursor steps over, because the sliders are drawn there:

```ts
slider('M_SCRNSZ', 's', 'screenblocks', MIN_SCREENBLOCKS, MAX_SCREENBLOCKS),
null,
```

**`src/core/render/viewWindow.ts`** (tests: `viewWindow.test.ts`): where a view of each size goes, and the border: a floor tile repeated, with a frame of eight little pictures.

**`src/core/render/Framebuffer.ts`** (tests: in `viewWindow.test.ts`): the trick that puts the view in the middle. The screen is one long row of bytes, so starting later in it moves everything drawn:

```ts
return new Framebuffer(this.width, this.height - y, this.pixels.subarray(y * this.width + x));
```

Nothing is copied, and no drawing code had to change. The original does the same with tables of where each row and column begins.

**`src/core/render/Renderer.ts`**: `resized` makes a renderer with new tables and the same pictures.

**`src/core/game/buildTicCmd.ts`** (tests: `buildTicCmd.test.ts`): `scaleMouse`, and the mouse's half of the TicCmd.

**`src/core/ui/hud.ts`** (tests: `hud.test.ts`): messages can be off. "Messages OFF" has to show anyway, so it's *forced*.

**`src/platform/browser/`** (tests: `input.test.ts`, `e2e/options.spec.ts`, `e2e/mouse.spec.ts`): `MouseInput` adds up movement between tics, and `main.ts` takes the pointer on a click.

## Gotchas & vanilla quirks

- **The menu doesn't resize anything.** It changes a number, and the next frame notices. The original has a flag for it (`setsizeneeded`), since a frame might be half drawn when the key arrives.
- **Moving the mouse forwards walks you forwards.** That's how the original works, and it surprises people today. There's no looking up or down.
- **Escape never reaches the page while the browser holds the mouse.** It only lets go. So losing the mouse is what opens the menu, which also pauses the game if you switch windows.
- **The browser says you have the mouse slightly before it tells you.** `document.pointerLockElement` changes first and the event comes a moment later. Reading the first while acting on the second lost a movement now and then, so the shell goes by the event alone.
- **After Escape, browsers refuse the mouse for about a second.** If a click doesn't take it, click again.
- **Buttons:** left fires, right makes sideways movement a sidestep, middle walks. The click that takes the mouse doesn't fire.
- **Messages turned off stay in the player's mailbox**, as in the original, so the last one can turn up after "Messages ON" has gone.
- **We start at size 10.** The original starts at 9, with a border.
- **The debug overlays (C, L, N) need the rows under the view**, so they put it back to size 10 while they're on.
- **Settings last until you reload.** The original saves them to a file.
- **Left out:** low detail and the sound volumes.
- **`mouse.spec.ts` uses the whole of Chromium**, still headless, because Playwright's cut-down one refuses pointer lock.
- **Lesson 51a's pictures show the main menu without Options.** They're kept as they were.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/ui/menu.ts` (`options`, `drawOptions`, `drawThermo`) | `OptionsDef`, `M_DrawOptions`, `M_DrawThermo` (m_menu.c) |
| `src/core/ui/menu.ts#slider` | `M_SizeDisplay`, `M_ChangeSensitivity` (m_menu.c) |
| `src/core/render/viewWindow.ts#viewWindow` | `R_ExecuteSetViewSize` (r_main.c), `R_InitBuffer` (r_draw.c) |
| `src/core/render/viewWindow.ts#drawViewBorder` | `R_FillBackScreen` (r_draw.c) |
| `src/core/render/Framebuffer.ts#subview` | `ylookup`, `columnofs` (r_draw.c) |
| `src/core/game/buildTicCmd.ts#scaleMouse` | `G_Responder` (g_game.c) |
| `src/core/game/buildTicCmd.ts#build` | `G_BuildTiccmd` (g_game.c) |
| `src/core/ui/hud.ts#force` | `message_dontfuckwithme` (hu_stuff.c) |

## Try it

```
npm run dev                        # ?map=MAP01&view=3d, Escape, Options
npm test -- menu viewWindow buildTicCmd hud input
npm run test:e2e -- options mouse
```

The options:

![End Game, Messages: On, and two sliders](img/51b-options.png)

Two sizes down, seen behind the menu:

![The view shrinks behind the options](img/51b-options-small.png)

Playing at that size. The pistol shrinks too:

![A 256 by 128 view in a stone border](img/51b-small-view.png)

All the way up, with no status bar:

![The view filling the screen](img/51b-full-screen.png)

## Quiz (optional)

1. Why does the renderer need new tables for a smaller view, when it could draw the big one and shrink it?
   <details><summary>Answer</summary>Shrinking a finished picture means drawing all of it first, which saves nothing. Fewer columns is what makes it faster, and each of those columns looks in a different direction from before, so the tables have to change.</details>
2. How can the view move to the middle of the screen without changing the code that draws walls?
   <details><summary>Answer</summary>The code writes to "row × 320 + column" from the start of an array. Hand it an array that starts further into the screen, with rows still 320 long, and every pixel lands that much further along.</details>
3. The browser sends the mouse's movements whenever it likes. Why add them up and hand them over once a tic?
   <details><summary>Answer</summary>The game only moves on in whole tics, and one TicCmd has to describe everything the player did in each. Acting on every event would also make the result depend on how often the browser sends them.</details>
4. Would changing the sensitivity spoil a recorded game?
   <details><summary>Answer</summary>No. It's applied before the TicCmd is made, and a recording holds TicCmds. Played back, it turns by the same amounts whatever the slider says now.</details>
5. What would go wrong if "Messages OFF" were an ordinary message?
   <details><summary>Answer</summary>You'd never see it: by the time it's due to show, messages are off.</details>

## Further reading

- Doom Wiki: *Screen size*, *Options*, *Mouse*.
- linuxdoom-1.10: `m_menu.c`, `r_draw.c`, `r_main.c`, `g_game.c`.
- MDN: *Pointer Lock API*.
