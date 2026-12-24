# Lesson 61: What's in view: monsters & things

**Goal:** Describe the things in view in a few short lines of text.
**Branch:** lesson/61-whats-in-view-things · **Date:** 2026-12-24

## Observable outcome

A screenshot of Freedoom's MAP14 beside the text an agent gets for the same moment: `npx playwright test e2e/agent-view.spec.ts`.

## In plain English

Imagine playing by phone, with a friend looking at the screen for you. A good friend says "two men with guns, one straight ahead, one a bit to the left". They don't read out every pixel, they don't use names from the manual, and they don't mention the monster behind the wall. Today we build that friend. If they say too little the agent dies, if they say too much it's slow and costly, and if they say what nobody could see it's cheating.

## Key concepts

- **Token**: the small pieces of text a language model reads, about four letters each. Every one costs time and money, so each detail has to earn its place.
- **Line of sight**: whether a straight line from the eye reaches something without hitting a wall.
- **Colormap**: one of 32 ever darker copies of the palette. The engine picks one for each thing it draws, by the light in its room and how far away it is.
- **Fairness**: the text may only say what a player could see on the screen.
- **Describing by looks**: "brown spiky creature", not its name, so the agent finds out what things do by playing.

## The problem

In 1993 the picture was the only output, and it was made for eyes. A language model can be sent a picture, but it costs far more than a few lines of text, and small models read small pictures badly. The sim knows everything exactly, including what no player could know. So the work isn't finding things out; it's leaving things out.

## The idea

```mermaid
flowchart LR
  A["every thing<br/>in the level"] --> B{"on screen, and<br/>big enough?"} --> C{"line of<br/>sight?"} --> D{"light<br/>enough?"} --> E["describe<br/>by looks"] --> F["group, round,<br/>cut to a budget"] --> G["text"]
```

## Plan

- [x] What a player can see: in front, on screen, in sight, in the light
- [x] A look for every thing
- [x] The text: grouped, rounded, and never too long
- [x] Check it against the real picture

## What we built

**`src/agent/view/things.ts`** (test: `things.test.ts`) decides what the player can see. A thing has to pass four tests:

1. **On the screen.** Within 45 degrees either side, and not above or below the picture. A flask at your feet is off the bottom.
2. **Big enough.** At least 4 pixels tall. You can't point at a speck.
3. **Lit.** The engine draws everything through one of 32 colormaps, from full bright to black. We work out which one it would use:

```ts
const band = Math.min((thing.subsector.sector.lightlevel >> LIGHTSEGSHIFT) + extralight, LIGHTLEVELS - 1);
const scale = Math.min(((HALF_WIDTH / ahead) * FRACUNIT) >> LIGHTSCALESHIFT, MAXLIGHTSCALE - 1);
return scalelight[band]![scale]! <= DARKEST;
```

   Things that glow always pass. A gun's flash lights up a dark room for a moment, here as on the screen.

4. **No wall in the way.** The monsters' own test, `checkSight`.

Lesson 60's turns now use the same answer, so they no longer stop for a monster in the dark.

**`src/agent/config/looks.ts`** says how each thing looks: `MT_TROOP: 'brown spiky creature'`. There's a list for Freedoom's pictures (`FREEDOOM_LOOKS`), and a short one for where the original's differ (`ORIGINAL_LOOKS`), written from the shareware WAD. A lump called `FREEDOOM` says which to use. Things that are gone in a moment, like a puff of smoke, are `null`: left out on purpose.

**`src/agent/view/format.ts`** (test: `format.test.ts`) writes the text:

```
3 x bare-chested masked man with a pistol: 490 left 11; 510 left 18; 510 right 18
red keycard: 330 right 40 up 110
```

- Shots in the air come first, then monsters, then things to pick up, then the rest.
- Things that look alike share a line. The description is the expensive part, so it's only paid for once.
- `left 11` is exactly what to write in a slip to face it.
- Distances are rounded to 10, and heights are only given if they're more than a step.
- It's never more than 600 characters, about 150 tokens. If something doesn't fit, it says how many things it left out.

**`src/agent/config/limits.ts`** has the new numbers to tune: how dark, how small, how long.

**`e2e/agent-view.spec.ts`** checks that the picture in the browser and the text are from the same moment, and takes the screenshots.

**Nothing in `src/core` changed.**

## Gotchas & vanilla quirks

- **How dark is too dark?** We measured it: draw a frame with and without a thing, and compare the pixels. In good light they differ by about 60 in 255. From colormap 26 on it's often under 10, which is black on black.
- **Checked against the real picture.** A test hides each thing the text mentions and draws again. If no pixel changes, it wasn't really visible. At least 9 in 10 have to pass on each of five maps.
- **The rest are behind something.** Only walls block sight here. A thing right behind a pillar or another monster may still be mentioned.
- **Only a thing's middle counts.** One that's half round a corner may be drawn but not mentioned.
- **Looks belong to a WAD.** Freedoom's "pink fleshy worm" is a "bulky pink beast" in the original's files, and its green flask is blue. The shareware WAD only has the first episode's things, so a full game's WAD would still get Freedoom's words for the rest.
- **Your own shots aren't mentioned**, only other people's.
- **A model may still guess.** "Brown spiky creature" that throws fireballs isn't hard to place. We can hold back the name, not what a model already knows.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/agent/view/things.ts`, on screen and lit | `R_ProjectSprite`, `R_AddSprites` (r_things.c) |
| its line of sight | `P_CheckSight` (p_sight.c) |
| the light tables | `R_ExecuteSetViewSize` (r_main.c) |
| `src/agent/view/format.ts`, `src/agent/config/looks.ts` | none |

## Try it

`npx playwright test e2e/agent-view.spec.ts` prints the text and takes the pictures.

![MAP14, first tic: one man in a pool of light, and two lamps](img/61-map14.png)

```
bare-chested masked man with a pistol: 320 ahead down 60
2 x small yellow lamp: 200 left 40 down 50; 200 right 40 down 50
```

There are two more men in that room, about 360 away on either side. You can't see them, so the text doesn't mention them. Lesson 58's list did.

![MAP02, first tic: three men across the water, and a red keycard up on the right](img/61-map02.png)

```
3 x bare-chested masked man with a pistol: 490 left 11; 510 left 18; 510 right 18
red keycard: 330 right 40 up 110
```

## Quiz (optional)

1. Why not send the agent a list of everything nearby, and let it work out what matters?
<details><summary>Answer</summary>Two reasons. It would cost tokens every turn for things that don't matter. And it would know things no player could, such as what's behind a wall, so its score would mean nothing.</details>

2. The text says "left 12", not "bearing 12.3 degrees". What does that buy?
<details><summary>Answer</summary>It's the same wording a slip uses, so the agent can copy it straight in to face the thing. There's no sign to get the wrong way round, and it's shorter.</details>

3. A monster stands in a dark room. You fire, and it appears in the text for one look, then it's gone. Bug or not?
<details><summary>Answer</summary>Not a bug. The muzzle flash lights the room for a moment, on the screen as well. A player would catch the same glimpse.</details>

4. Why does the test that the text matches the picture remove each thing and draw again, instead of checking the same maths?
<details><summary>Answer</summary>Checking the maths against itself would pass even if the maths were wrong. The renderer is separate code and is what a player really sees, so agreeing with it means something.</details>

5. Why is "dead body" used for every dead monster?
<details><summary>Answer</summary>Which monster it was hardly ever matters, and one shared description lets them all share a line. It's a detail that doesn't earn its tokens.</details>

## Further reading

- `docs/mcp-requirements.md`, "What the agent sees" (V1 to V3).
- Lessons 25 (lighting) and 30 (projecting things).
- `r_things.c` in linuxdoom-1.10: `R_ProjectSprite`.
