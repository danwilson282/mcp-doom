# Lesson 50: The status bar

**Goal:** A working status bar: ammo, health, armour, arms, keys and face.
**Branch:** lesson/50-status-bar · **Date:** 2026-12-23

## Observable outcome

The grey strip under the view becomes the real bar. On MAP01 you pick something up with a new gun in hand and the face grins; a monster hits you and it winces; you die and so does it. The numbers follow your health, ammo and armour.

An e2e spec (`npm run test:e2e -- statusbar`) plays it in Node and in the browser and saves screenshots.

## In plain English

A car has a dashboard so the driver doesn't have to open the bonnet to check the oil. This is the player's: how healthy you are, how much ammo is left, which guns and keys you hold. In the middle is a face, and it's the cleverest part. You're watching the action, not the numbers, but you still notice a face that's bleeding, or turning its eyes to where you've been hit from. It tells you how you're doing without you having to read anything.

## Key concepts

- **Widget**: one piece of the bar that shows one value, such as a number or an icon. Each has a fixed place, a set of pictures and something to read. They're like small pure components: value in, pixels out.
- **Right-aligned numbers**: a number is drawn from its last digit leftwards, so 9, 99 and 100 all end in the same place.
- **The face index**: 42 pictures in a row. Five sets of eight, from healthy to bloody, then the god-mode face and the dead one.
- **Priority**: several things can happen at once, but there's one face. Each reason has a rank, and a lower one can't interrupt a higher one until its time is up.
- **`M_Random`**: the dice for things that don't matter to the game. Which way the face glances uses these, so it can't change a replay.

## The problem

The screen is 320×200 and drawing the 3D view is the slow part. A bar 32 rows high is a sixth of the screen that costs almost nothing to draw, so it made the game faster as well as clearer.

Even so, copying it every frame was worth avoiding on a 386. The original keeps a spare copy of the empty bar, remembers what each widget showed last, and redraws only the ones that changed. That's the idea behind a virtual DOM. We draw the whole bar every time: a few thousand pixels is nothing now, and there's no remembered state to get wrong.

## The idea

```mermaid
flowchart LR
  P["Player<br/>health, ammo, armour,<br/>weapons, keys"] --> D["StatusBar#drawer<br/>once a frame"]
  P --> T["StatusBar#ticker<br/>once a tic"]
  R["M_Random"] --> T
  T -- "faceindex" --> D
  W["loadStatusBar<br/>STBAR, STTNUM, STF…"] --> D
  D --> FB["framebuffer rows 168 to 199"]
```

Which face? The first of these that applies, unless a higher one is still showing:

```mermaid
flowchart TD
  A{"dead?"} -- yes --> A1["9: dead face"]
  A -- no --> B{"new weapon, just picked<br/>something up?"}
  B -- yes --> B1["8: evil grin, 2 s"]
  B -- no --> C{"hurt by someone?"}
  C -- yes --> C1["7: look towards them, 1 s"]
  C -- no --> D{"hurt by slime<br/>or yourself?"}
  D -- yes --> D1["6: grit teeth, 1 s"]
  D -- no --> E{"fire held for 2 s?"}
  E -- yes --> E1["5: grit teeth"]
  E -- no --> F{"god mode or<br/>invulnerable?"}
  F -- yes --> F1["4: glowing eyes"]
  F -- no --> G["0: glance about,<br/>a new look every 17 tics"]
```

The bar's layout, in pixels:

```
x:  0      44 48    90   104   143     179      221 239   276-314
   | AMMO    | HEALTH % | ARMS |  FACE  | ARMOUR % |KEY| BULL  50/200 |
   |         |          | 2 3 4|        |          |KEY| SHEL   0/50  |
   |         |          | 5 6 7|        |          |KEY| ROCK, CELL   |
```

## Plan

- [x] Loading the pictures, and drawing a number
- [x] The whole bar from a player's stats
- [x] The face: pain, priorities, timers
- [x] `Game` runs it; the shell draws it under the 3D view and the automap
- [x] MAP01 played: e2e spec, hashes and screenshots

## What we built

**`src/core/ui/statusbar.ts`** (tests: `statusbar.test.ts`): the whole bar. It has three parts.

*Loading.* `loadStatusBar` decodes the pictures once. `FACE_LUMPS` lists the 42 faces in the original's order, so a face is just a number: `pain level × 8 + which look`.

*Drawing.* `drawNum` works from the right, peeling off the last digit each time:

```ts
for (let i = 0; i < 3 && (num || i === 0); i++) {
  at -= digits[0]!.width;
  drawPatch(fb, at, y, digits[num % 10]!);
  num = Math.trunc(num / 10);
}
```

The `i === 0` is what makes zero show as `0` and not as nothing. `StatusBar#drawer` then draws the empty bar and puts each widget on top, reading straight from the player.

*The face.* `StatusBar#ticker` runs once a tic. It's the only part with a memory, because a look lasts longer than the event that caused it. Each reason is guarded by the priority of what's showing now:

```ts
if (this.priority < 8 && player.damagecount && player.attacker && player.attacker !== player.mo) {
  show(7, pain + (ouch ? ST_OUCHOFFSET : towards(player, player.attacker)), ST_TURNCOUNT);
}
```

A grin is 8, so a hit can't cut it short. A second hit is 7 and `7 < 8`, so it does replace the first one's face. When the timer runs out, the face drops to priority 0 and glances about.

**`src/core/game/Game.ts`** (tests: `Game.test.ts`): ticks the face after the world and before the HUD, with one `M_Random` roll. It restarts the bar whenever a level starts, so weapons you carried in don't earn a grin.

**`src/platform/browser/main.ts`** (test: `e2e/statusbar.spec.ts`): draws the bar under the 3D view and the automap, and makes the automap 168 rows high. The 3D view already was: earlier lessons left the bar's rows plain grey. A WAD without the pictures gets no bar and a note in the status line. The debug overlays that print in those rows (C, L, N) hide it while they're on.

## Gotchas & vanilla quirks

- **The "ouch" face is backwards.** It was meant for losing more than 20 health at once. The original subtracts the wrong way round, so it needs you to *gain* more than 20 while still hurting, such as grabbing a medikit in a fight. That's why few players ever saw it.
- **Rage or a turn depends on the compass.** Someone within 45° of straight ahead should get the rage face. The difference between the two angles isn't wrapped round the circle, so facing 0° with the attacker at 350° counts as 350° apart, and the face turns instead.
- **The super shotgun doesn't light the 3.** The bar looks at six weapons, and that one was added in the sequel.
- **A new weapon needs a pickup flash to be noticed.** The check is inside "did you just pick something up?". The debug hook's `giveWeapon` doesn't flash, so in our script the grin waits for the first armour bonus.
- **The dice are rolled every tic**, even when the face isn't due to change. They're `M_Random`'s, so the sim's `P_Random` never notices.
- **Older specs** compare frames without a bar, so they now open the page with `?hud=0`. `?statusbar=0` hides just the bar, for Lesson 49's.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/ui/statusbar.ts#loadStatusBar` | `ST_loadGraphics` (st_stuff.c) |
| `src/core/ui/statusbar.ts#drawNum` | `STlib_drawNum` (st_lib.c) |
| `src/core/ui/statusbar.ts#StatusBar.start` | `ST_Start`, `ST_initData` (st_stuff.c) |
| `src/core/ui/statusbar.ts#StatusBar.ticker` | `ST_Ticker`, `ST_updateFaceWidget` (st_stuff.c) |
| `src/core/ui/statusbar.ts#StatusBar.drawer` | `ST_Drawer`, `ST_drawWidgets` (st_stuff.c) |
| `src/core/ui/statusbar.ts#painOffset` | `ST_calcPainOffset` (st_stuff.c) |

## Try it

```
npm run dev                       # then play; V cycles the views, the automap among them
npm test -- statusbar             # numbers, widgets, every face
npm run test:e2e -- statusbar     # the script below, in Node and the browser
```

The script's faces, printed by the spec:

```
fresh        STFST02   health 100%  armour 0%  bullets 50  shells 8
bonuses      STFST02   health 100%  armour 0%  bullets 50  shells 8
grin         STFEVL0   health 100%  armour 2%  bullets 50  shells 8
hurt         STFTR00   health  81%  armour 0%  bullets 50  shells 8
worse        STFTR20   health  48%  armour 0%  bullets 50  shells 8
nearly-dead  STFTR40   health   3%  armour 0%  bullets 50  shells 8
dead         STFDEAD0  health   0%  armour 0%  bullets 50  shells 8
```

A new shotgun and an armour bonus:

![The full bar: 8 shells, 100% health, 2% armour, weapons 2 and 3 lit, and a grinning face](img/50-statusbar-grin.png)

Clawed from behind, eyes turned towards the imp:

![48% health and a bloodied face looking to the side](img/50-statusbar-worse.png)

Dead:

![0% health and the dead face](img/50-statusbar-dead.png)

The automap stops at the bar:

![The automap above the status bar, its title just over the bar](img/50-statusbar-automap.png)

## Quiz (optional)

1. Why does the face roll `M_Random` and not `P_Random`?
   <details><summary>Answer</summary>The face changes nothing in the game. If it used the sim's dice, every roll would shift the ones monsters and damage get, so a run with no status bar (a headless one, say) would play out differently from one with it.</details>
2. The numbers have no memory, but the face does. Why?
   <details><summary>Answer</summary>A number shows what's true now, so it can be read from the player each frame. A face shows something that happened: the hit takes one tic, but the look lasts a second. Something has to remember what's showing, for how long, and how important it is.</details>
3. You pick up a new gun and an imp hits you half a second later. What does the face do, and what if the hit kills you?
   <details><summary>Answer</summary>It keeps grinning: the grin has priority 8 and being hit has 7. Death has 9, so the dead face takes over at once.</details>
4. The original redraws only the widgets that changed. What did that buy, and why don't we do it?
   <details><summary>Answer</summary>On a 386, copying pixels to the screen was slow, and most tics nothing on the bar changes. For us it's a few thousand pixels. Redrawing everything means there's no remembered state that could get out of step with the screen.</details>
5. What would you see if `StatusBar#start` didn't copy the weapons you own?
   <details><summary>Answer</summary>The first thing you picked up on every level, even a health bonus, would make the face grin, because the weapons you carried in would look new.</details>

## Further reading

- Doom Wiki: *Status bar*, *Doomguy's face*, *Ouch face*.
- linuxdoom-1.10: `st_stuff.c`, `st_lib.c`.
- *Game Engine Black Book: DOOM*, the status bar section.
