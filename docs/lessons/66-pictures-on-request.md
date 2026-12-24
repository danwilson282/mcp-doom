# Lesson 66: Pictures on request

**Goal:** Let the agent ask for a screenshot, or a map of where it's been.
**Branch:** lesson/66-pictures-on-request · **Date:** 2026-12-24

## Observable outcome

📸 The two screenshots and the map, from the same moment of a run on Freedoom's MAP01: `npx playwright test pictures`.

## In plain English

So far the agent plays like someone being talked through a house over the phone: "there's a door ahead, 25 steps away". Mostly that's enough. But sometimes you'd say "just send me a photo", or want to see the floor plan you've been sketching as you go. Today we let the agent ask for both. The floor plan has to be honest, though: it may only show rooms the agent has actually looked into.

## Key concepts

- **Token**: the unit a model reads, and is charged, in. A word or so of text is one; a picture costs some too.
- **Patch**: a model reads a picture in squares, for Claude 28 × 28 pixels, at about a token each. So a picture's price is its size, whatever is in it.
- **Automap**: the game's own map. It draws only the walls you've seen.
- **Seen flag** (`ML_MAPPED`): a mark on each wall, made by the 3D renderer when it draws that wall. Nothing else sets it.
- **Averaging down**: making a picture smaller by blending each block of pixels into one, so that thin things fade instead of vanishing.

## The problem

In 1993 the automap had to know which walls the player had seen, on a machine with no time to work it out. The renderer was already finding exactly the walls on screen, every frame, so it left a mark on each as it went by: one OR instruction. It's a lovely shortcut with a catch. Seeing is a side effect of *drawing*, and our agent's game is hardly ever drawn: only once, at the end of a turn. Whatever it ran past in between would be missing from its map.

## The idea

```mermaid
flowchart LR
  slip["a turn: up to 70 tics"] --> tick["one tic"]
  tick --> draw["draw it, though nobody looks"]
  draw -->|"marks each wall drawn"| flags["ML_MAPPED flags"]
  draw --> tick
  flags --> map["map tool"]
  draw --> shot["screenshot tool"]
```

```mermaid
flowchart LR
  tools["agent/tools.ts<br/>screenshot, map"] --> pics["agent/pictures.ts<br/>palette numbers and a palette"]
  pics --> mcp["platform/mcp/server.ts<br/>PNG, then base64"]
  mcp --> agent["an image in the tool's result"]
```

## Plan

- [x] Draw every tic, so that the seen flags are right
- [x] The screenshot, in two sizes
- [x] The map: only what's been seen, as big as fits
- [x] The tools, and images over MCP
- [x] The same moment, three ways, checked against the browser

## What we built

### `src/agent/pictures.ts` (`pictures.test.ts`)

The camera and the floor plan. Both give a `Picture`: palette numbers and a palette, like the screen itself. This folder may not touch files, so whoever delivers a picture makes a file of it.

**`drawnEveryTic`** wraps the game so that every tic is drawn, though nobody looks:

```ts
tick: (cmd) => {
  headless.tick(cmd);
  headless.screen();
},
```

It costs about a millisecond a tic. Without it, the map would leave out whatever the agent ran past in the middle of a turn. A test plays the same inputs both ways, and drawn only once, the map knows fewer walls.

**`screenshot`** copies the screen. `small` goes through `shrink`, which turns each block of 2 × 2 pixels into its average colour, then finds the palette's nearest. Keeping every other pixel would be simpler, but anything one pixel wide would have an even chance of vanishing.

**`mapPicture`** is the real automap, with nothing revealed, zoomed so that all the agent has seen fills the picture. A player could zoom it the same way.

### `src/agent/config/pictures.ts`

The sizes, in one place. A size is a price: see below.

### `src/agent/tools.ts` (`tools.test.ts`), `src/agent/host.ts`

Two more tools, `screenshot` and `map`. A tool can now answer with a picture beside its words, and an input can have a fixed list of choices. Both tools still work after a death, when seeing what went wrong is most useful.

### `src/platform/mcp/server.ts` (`server.test.ts`)

Turns the picture into a PNG, with the encoder from Lesson 58, then into base64, because JSON can't hold bytes:

```ts
return { content: [{ type: 'image', data, mimeType: 'image/png' }, words], isError };
```

### `e2e/pictures.spec.ts`

Presses the same keys in the browser, a tic at a time, then opens its automap with nothing revealed. It matches the agent's to the pixel.

## What a picture costs

A model pays for a picture by its size, whatever is in it. For Claude it's about one token for each 28 × 28 pixels, rounding up each way:

| Picture | Pixels | Tokens, about |
|---|---|---|
| `small` | 160 × 100 | 24 |
| `original`, `map` | 320 × 200 | 96 |
| the original, enlarged 3 × | 960 × 600 | 770 |
| a full HD screenshot | 1920 × 1080 | 1,560 to 2,691, depending on the model |

The text view was about 400 characters in the levels we measured, so roughly 100 tokens. **At this size a picture costs about the same as the words.** A screen made for a 1993 PC turns out to be just the right size for a language model. That's why `screenshot` gives you the original unless you ask for the small one.

## Gotchas & vanilla quirks

- **Seeing is a side effect of drawing.** A function that looks as if it only reads the level changes it. The sim never looks at that flag, so drawing can't change the game: a test compares the sim's hash with and without.
- **The browser draws once a frame, not once a tic.** Normally that's every tic. In the test it had to be told, a tic at a time, or its map would have been the one with walls missing.
- **"Seen" means drawn, not noticed.** A wall one pixel wide in the distance counts. So does one too dark to make out, which the text view leaves out. That's the original's rule, and a player's map has them too.
- **Secret doors look like walls** on the map, as they do for a player.
- **The arrow is drawn to scale,** so it's tiny on a big map.
- **Small pictures are harder to read.** Anthropic's documentation warns that models may make mistakes with pictures under 200 pixels, and `small` is 160 × 100. Whether it's worth it is something to find out by playing.
- **The control room doesn't show when the agent asks for a picture.** It takes no game time.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `screenshot` | `M_ScreenShot` (m_misc.c), which wrote a PCX file |
| `mapPicture` | `AM_Drawer` (am_map.c) |
| The seen flag | `ML_MAPPED`, set in `R_StoreWallRange` (r_segs.c) |
| `drawnEveryTic` | `D_Display`, called after every pass of `D_DoomLoop` (d_main.c) |

## Try it

```bash
npx playwright test pictures
```

It writes these to `docs/lessons/img/`, all from the same moment on MAP01. They're enlarged here to look at; the agent gets them at their real size.

`screenshot`, original:

![The agent's view: a hall with a monster at the far end](img/66-original.png)

`screenshot`, small: a quarter of the tokens, and the monster has almost gone:

![The same view at half the size each way](img/66-small.png)

`map`: only the walls it has seen, with gaps where it hasn't looked:

![The automap of the part of the level seen so far](img/66-map.png)

An agent that's already connected needs to reconnect to get the new tools. Then ask it to "take a screenshot and tell me what you see".

## Quiz (optional)

1. The agent runs past an open doorway in the middle of a turn. Why was it missing from the map before we drew every tic?
   <details><summary>Answer</summary>The renderer marks walls as it draws them, and nothing else does. We only drew at the end of the turn, when the doorway was behind the agent. As far as the game knew, nobody had ever seen it.</details>
2. A busy fight and an empty black corridor, both 320 × 200. Which screenshot costs more tokens?
   <details><summary>Answer</summary>Neither. The price depends on the size in pixels, not on what's in it. The PNG file of the fight is bigger, but the model doesn't pay by the byte.</details>
3. Why average each block of pixels for the small screenshot, instead of keeping one pixel in four?
   <details><summary>Answer</summary>Something one pixel wide, like a distant monster's arm, would be either kept whole or lost, depending on where it fell. Averaged, it's always there, though fainter.</details>
4. Couldn't we work out which walls have been seen from the text view's rays, and skip the drawing?
   <details><summary>Answer</summary>The rays are 31 lines with gaps between them, so they'd miss narrow walls that a player sees. The map would no longer be the one a player gets, and the point is to give the agent just that: no more, no less.</details>
5. `src/agent` can't write a PNG. Why is that a good thing?
   <details><summary>Answer</summary>Compressing one uses Node's zlib, which a web page doesn't have. Keeping pictures as plain pixels means the page in Lesson 71 can use the same tools, and make its images with a canvas.</details>

## Further reading

- am_map.c, `AM_drawWalls` and `AM_Drawer`; r_segs.c, `R_StoreWallRange`; m_misc.c, `M_ScreenShot`.
- Anthropic's documentation, *Vision*: how images are resized and counted.
- The Model Context Protocol: image content in tool results.
- `docs/mcp-requirements.md`: V4, V5 and T1.
