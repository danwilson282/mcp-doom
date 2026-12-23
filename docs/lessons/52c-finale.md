# Lesson 52c: The finale

**Goal:** Story text at the end of an episode, and after some MAPxx levels.
**Branch:** lesson/52c-finale · **Date:** 2026-12-23

## Observable outcome

Run `npm run dev` with `?wad=freedoom1.wad&map=E1M8` and finish the level. A story types itself out over a tiled floor, then melts into a closing picture. With Freedoom's other WAD, finishing MAP06 stops for a text on the way to MAP07.

`npm run test:e2e -- finale` plays both in Node and in the browser, checks they match, and saves pictures.

## In plain English

This is the page of story you get at the end of a chapter. The words appear one letter at a time, as if somebody were typing them, and then there's a picture. It gives you a reward for finishing and a reason to start the next chapter. Without it, beating an episode would leave you looking at a frozen level.

## Key concepts

- **Finale**: the screens after the last level of an episode, and the short breaks some MAPxx levels are followed by.
- **Typing out**: nothing is animated, really. Each frame draws the start of the text, up to a length worked out from how long it's been showing.
- **Flat**: a 64×64 floor picture. Repeated across the screen, it makes a cheap background.

## The problem

A full-screen picture took 64 KB of a few megabytes, and a place on the floppy disks. A page of text over a floor tile needs almost nothing new: the letters and the tile are in the WAD already, and the words are a few hundred bytes. The slow typing also makes one screen last most of a minute.

## The idea

Which way a game goes when a level ends:

```mermaid
flowchart TD
  X["a level ends"] --> E{"ExM8?"}
  E -- yes --> T1["text<br/>(can't be skipped)"] --> P["picture<br/>stays until you use the menu"]
  E -- no --> I["intermission"] --> S{"does this level<br/>have a text?"}
  S -- no --> N{"is there a next map?"}
  S -- yes --> T2["text<br/>until a press"] --> N
  N -- yes --> L["the next level"]
  N -- no --> D["the title"]
```

How much text shows, by tics since it began:

```
tic:      0 ... 12   13    16    19    22
letters:  0          1     2     3     4      one every 3 tics, after a short wait
                     T     TH    THE   THE_
```

## Plan

- [x] Which maps have a text
- [x] The typing, and when it's over
- [x] Drawing it: the tile, the letters, the pictures
- [x] `Game`: into the finale, and out of it
- [x] The shell, and the e2e spec

## What we built

**`src/core/ui/finale.ts`** (test: `finale.test.ts`): the stories, and the screen that tells them.

`storyAfter` looks up a map's `Story`: its words, the floor tile behind them and the picture that follows. `Finale` shows it. The typing has no state of its own beyond a count of tics:

```ts
return this.story.text.slice(0, Math.max(0, Math.trunc((this.count - TEXTDELAY) / TEXTSPEED)));
```

That's how the original does it too: each frame starts again from the first letter, over a freshly drawn background.

`ticker` returns what has just happened: `'picture'` when an episode's text gives way to its picture, or `'done'` when a button ends a MAPxx break.

Episode 3's picture is two screens wide. It starts on the second and slides along to the first, by drawing both side by side and moving them.

**`src/core/render/flats.ts#tileFlat`** (test: `flats.test.ts`): covers the screen with a repeated floor tile. Lesson 51b's view border had this loop already, so we moved it here for both to use.

**`src/core/game/Game.ts`** (test: `Game.test.ts`): decides when. ExM8 goes straight to the finale. For a MAPxx level the text is looked up as the level ends, since that's when we know which exit was used, and it's kept until the intermission is over. When there's nowhere left to go, it's back to the title.

**`src/platform/browser/main.ts`** (test: `e2e/finale.spec.ts`): loads the tiles and pictures, and draws them when that's the gamestate.

## Gotchas & vanilla quirks

- **The words are ours.** The original's are part of the commercial game, so they can't go in this repo. They're made to fit any WAD, and aren't Freedoom's own story.
- **An episode's text can't be hurried**, as in the original. A MAPxx text can be skipped, but not in the first 51 tics.
- **Holding a button counts here.** The intermission wants a new press. This only asks whether anything is down.
- **An episode's picture never ends.** You leave through the menu (Escape).
- **A new line takes as long to type as a letter**, so a blank line is a short pause.
- **The font has only capitals**, so small letters are drawn as capitals.
- **MAP15 and MAP31 have a text only if you leave by the secret exit.**
- **Episode 1's picture depends on the WAD**: the credits if there's an episode 4, or a help page if not, as in the original.
- **Not built:** after MAP30 the original parades every monster across the screen until you quit. Ours goes back to the title. Nor do we have the letters that get shot at the end of episode 3's picture.
- **After the last map of a WAD that stops early**, we go back to the title too. The original quits with an error.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/ui/finale.ts#storyAfter` | the switches in `G_WorldDone` (g_game.c) and `F_StartFinale` (f_finale.c) |
| `src/core/ui/finale.ts#Finale.ticker` | `F_Ticker` |
| `src/core/ui/finale.ts#Finale.drawer` | `F_Drawer`, `F_TextWrite`, `F_BunnyScroll` |
| `src/core/render/flats.ts#tileFlat` | the background loops in `F_TextWrite` and `R_FillBackScreen` (r_draw.c) |

## Try it

```
npm run dev       # then http://localhost:5173/?wad=freedoom1.wad&map=E1M8
npm test -- finale
npm run test:e2e -- finale
```

E1M8's text, 600 tics (17 seconds) in:

![A story part-way through being typed](img/52c-typing.png)

And the picture after it, which in Freedoom is its credits:

![The credits](img/52c-picture.png)

MAP06's, on the way to MAP07:

![The text after MAP06](img/52c-map06.png)

## Quiz (optional)

1. Drawing starts again from the first letter on every frame. Why not just add each new letter to what's on screen?
   <details><summary>Answer</summary>Something else may have been drawn over it, such as the menu. Working the whole picture out from one number means any frame is right on its own, whatever happened before it.</details>
2. Why is the story looked up when the level ends, and not when the intermission does?
   <details><summary>Answer</summary>It depends on which exit was used, and that's known then. MAP15 has a text only by its secret one. We work it out once and keep the answer.</details>
3. Why does a text ignore buttons for the first second and a half?
   <details><summary>Answer</summary>You've just pressed one to leave the intermission, and may still be holding it. Here a held button counts, so without the wait you'd skip the text before seeing it.</details>
4. Going from the text to the picture melts, though the gamestate is "finale" both times. How?
   <details><summary>Answer</summary>The game forgets what the screen last showed, just as it does for a new level. Then anything counts as new.</details>
5. What would an agent have to do to get from MAP06 to MAP07?
   <details><summary>Answer</summary>Two presses for the intermission, letting go in between, then any button once the text has been up for 51 tics. After E1M8 no input helps: it needs a new game.</details>

## Further reading

- Doom Wiki: *Text screen*, *Intermission*.
- linuxdoom-1.10: `f_finale.c`, and `G_WorldDone` in `g_game.c`.
