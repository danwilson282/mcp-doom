# Lesson 40c: Keys & locked doors

**Goal:** Pick up keycards and skull keys, and open the doors locked to them.
**Branch:** lesson/40c-keys-locked-doors · **Date:** 2026-12-22

## Observable outcome

In Freedoom2 MAP04 there's a blue door (lines 417 and 418, special 26) west of the start, and the blue keycard sits on a ledge north-west of it at (−524, 948). An e2e spec (`npm run test:e2e -- keys`) stands you in front of the door and presses use. The door stays shut, and the overlay's new `message` line reads *"You need a blue key to open this door"*. The spec then walks you over the blue keycard (the `keys` line changes from `none` to `blue card`), takes you back and presses use again, and the door opens. Both frames are checked against core's by hash and saved as `docs/lessons/img/40c-blue-door-shut.png` and `40c-blue-door-open.png`. In the browser (`npm run dev`, pick MAP04) you can make the same trip yourself.

## In plain English

Some doors have a coloured stripe or a coloured skull on them. They're locked, and open only for someone carrying the matching key. A key is a pickup like a clip of ammo, but instead of adding to a count it turns on one of six yes/no switches on the player (blue, yellow or red, each as a card or a skull). Before a locked door does anything else, it checks those switches. With no key it refuses and tells you which colour you need. With the key it opens exactly like an ordinary door. It's a bouncer checking for a wristband: either the blue card or the blue skull gets you through a blue door. Monsters have no wristbands, so they never get through, even though they're allowed to try.

## Key concepts

- **`cards[]`**: six booleans on the player, one per key (`it_bluecard`, `it_yellowcard`, `it_redcard`, `it_blueskull`, `it_yellowskull`, `it_redskull`), in vanilla's order.
- **`P_GiveCard`**: sets the flag and *sets* (not adds to) the gold flash. Picking up a key in a net game leaves it on the floor, so every player can take it.
- **The manual locked doors** (26–28, 32–34): `EV_VerticalDoor` checks the key *first*, before looking at the door. 26–28 open-wait-close, 32–34 open and stay open.
- **The locked switches and lines** (99, 133–137): `EV_DoLockedDoor` checks the key and then hands over to `EV_DoDoor` (tagged sectors, blazing open). 133/135/137 work once (S1), 99/134/136 again (SR).
- **Either key**: a lock asks "card *or* skull of this colour?". Two lines of code per colour.
- **The refusal**: the player's `message` (*"You need a blue key to open this door"*, or *"…to activate this object"* for a switch), shown on the HUD in Lesson 49, and the *oof* sound (Lesson 53).
- **Monsters**: may *try* 32–34 (they're on the monster-usable list), but the lock turns them away: no player, no keys.

## The problem

There's no inventory and no scripting language in 1993, so "locked" can't be a property a level designer attaches with a script. It has to be baked into the line special number: special 26 *means* "a door that needs blue". The check is a handful of lines in the C that handles the door, and the key is one byte in the player struct. Keeping cards as six fixed flags (rather than a list of what you've picked up) keeps the player struct a fixed size, which saves, net packets and the status bar's key icons all rely on.

## The idea

What happens when you press use on a locked door:

```mermaid
flowchart TD
  U["useSpecialLine(line)"] --> M{"monster?"}
  M -->|"yes, and not 1 or 32–34"| X0["false: can't use"]
  M -->|"no, or 32–34"| S{"line.special"}
  S -->|"26–28, 32–34"| V["evVerticalDoor"]
  S -->|"99, 133–137"| L["evDoLockedDoor"]
  V --> K1{"player has<br/>card or skull<br/>of that colour?"}
  L --> K2{"player has<br/>card or skull<br/>of that colour?"}
  K1 -->|"no (or a monster)"| R1["message: You need a … key to open this door<br/>(oof)"]
  K2 -->|"no (or a monster)"| R2["message: You need a … key to activate this object<br/>(oof)"]
  K1 -->|yes| D1["the sector behind opens<br/>(like door 1 or 31)"]
  K2 -->|yes| D2["evDoDoor(blazeOpen) on tagged sectors<br/>then flip the switch"]
```

The specials by colour:

| colour | manual, open-wait-close | manual, stay open | switch S1 (blazing) | switch SR (blazing) |
|---|---|---|---|---|
| blue | 26 | 32 | 133 | 99 |
| yellow | 27 | 34 | 137 | 136 |
| red | 28 | 33 | 135 | 134 |

Picking up a key:

```mermaid
flowchart LR
  T["touch BKEY / YKEY / RKEY<br/>BSKU / YSKU / RSKU"] --> G["giveCard(card)<br/>new: cards[card] = true, bonuscount = 6"]
  G --> N{"net game?"}
  N -->|yes| S["stays on the floor"]
  N -->|no| R["removed, itemcount, bonuscount += 6"]
```

## Plan

- [x] 1. The cards: `card_t` numbers, `player.cards` and `player.message`, `giveCard`, the key rows of `touchSpecialThing` (net games leave keys). (Deathmatch's free keys wait for deathmatch spawning: see Gotchas.)
- [x] 2. The lock check in `evVerticalDoor` (26–28, 32–34): refusal without the key, either colour opens, monsters turned away.
- [x] 3. `evDoLockedDoor` and the locked switch rows of `useSpecialLine` (99, 133–137).
- [x] 4. The shell: keys in the overlay and `stats()`; a Freedoom2 test and an e2e spec on MAP04's blue door, with the screenshot.

## What we built

### `src/core/sim/items.ts`: the key numbers (`items.test.ts`)

Six more numbers, in `card_t`'s order: the three cards, then the three skulls.

```ts
export const it_bluecard = 0;   // it_yellowcard 1, it_redcard 2
export const it_blueskull = 3;  // it_yellowskull 4, it_redskull 5
export const NUMCARDS = 6;
```

The order matters beyond tidiness: the status bar (Lesson 50) draws the key icons by index, and a save stores the array as it is.

### `src/core/sim/player.ts`: the key ring and a message slot (`spawn.test.ts`, `player.test.ts`)

The player gains `cards: boolean[]` (six `false`s from `newPlayer`, our `G_PlayerReborn`) and `message: string | null`, vanilla's `player->message`: the sim writes a sentence there, and the HUD (Lesson 49) will show it for a few seconds and clear it. `playerStats` copies both, so the debug hook (and later an agent) can see them.

### `src/core/sim/interaction.ts`: picking keys up (`interaction.test.ts`)

`giveCard` is `P_GiveCard`:

```ts
if (player.cards[card]) return;
player.bonuscount = BONUSADD;   // =, not +=
player.cards[card] = true;
```

The six key sprites (`BKEY YKEY RKEY BSKU YSKU RSKU`) map to cards in `KEY_ITEMS`. Their rows in `touchSpecialThing` call `giveCard` and then, in a net game, `return` before the item is removed: every co-op player needs their own key, so it stays put. In single player the item goes like any other, and the usual `bonuscount += BONUSADD` follows. `NOT_BUILT` is gone: every item kind is now handled.

### `src/core/sim/specials/doors.ts`: the locks (`doors.test.ts`, `doors.freedoom.test.ts`)

A `Lock` is a colour with its two keys, and two maps say which specials need which:

```ts
const DOOR_LOCKS   = new Map([[26, BLUE], [32, BLUE], [27, YELLOW], [34, YELLOW], [28, RED], [33, RED]]);
const SWITCH_LOCKS = new Map([[99, BLUE], [133, BLUE], [134, RED], [135, RED], [136, YELLOW], [137, YELLOW]]);
```

`unlocks(player, lock, what)` is the shared check. No player (a monster) is a plain no. A player with the card *or* the skull is a yes. Otherwise the player gets `You need a ${colour} key to ${what}` and a no.

- **`evVerticalDoor`** (`EV_VerticalDoor`) now starts with
  ```ts
  const lock = DOOR_LOCKS.get(line.special);
  if (lock && !unlocks(thing.player, lock, 'open this door')) return;
  ```
  Past that, 26–28 behave as 1 and 32–34 as 31: the `switch` further down already grouped them that way.
- **`evDoLockedDoor`** (`EV_DoLockedDoor`) is new. No player, false; no key, false and *"…to activate this object"*. Otherwise it's `evDoDoor(world, line, type)`, Lesson 37's tagged-sector door starter, and it returns what that returns.

### `src/core/sim/specials/use.ts`: the locked switch rows (`use.test.ts`)

```ts
case 133: case 135: case 137:   // S1: blue, red, yellow
  if (evDoLockedDoor(world, line, 'blazeOpen', thing)) changeSwitchTexture(world, line, false);
case 99: case 134: case 136:    // SR
  if (evDoLockedDoor(world, line, 'blazeOpen', thing)) changeSwitchTexture(world, line, true);
```

A refused switch returns false, so it keeps its texture and its special: come back with the key and it works. The comment on `MONSTER_USABLE` now says why 32–34 are on that list: monsters may *try* them, and the lock turns them away.

### The shell: `ticOverlay.ts` (`ticOverlay.test.ts`, `e2e/keys.spec.ts`)

The overlay's `kit` gains `cards` and `message`. That adds a `keys` line after the weapons (`keys      blue card   red skull`, or `none`) and, when there is one, a `message` line. Nothing clears the message yet (that's the HUD's timer), so the last one stays up. The e2e spec makes the whole trip on MAP04 in the browser and in Node, and checks that the shut and open frames match by hash.

## Gotchas & vanilla quirks

- **VANILLA QUIRK: a new key flashes for 12 tics, not 6.** `P_GiveCard` *sets* `bonuscount = BONUSADD`, then `P_TouchSpecialThing` adds `BONUSADD` as it does for every pickup. A second copy of a key you already hold just gets the usual 6. It's cosmetic, but `bonuscount` picks the palette, which is part of what an agent will see.
- **The key is checked before the door.** In `EV_VerticalDoor` the lock test comes before "is a door already moving here? turn it round". So without the key you can't close a locked door someone else opened.
- **Monsters can try 32–34 but never get through.** `P_UseSpecialLine` lets monsters use 1 and 32–34 (not 26–28). The lock then returns at once because `thing->player` is NULL. So the extra entries on that list do nothing in practice, which is presumably why nobody noticed.
- **The colour numbering isn't regular.** 26/27/28 are blue/yellow/red, but 32/33/34 are blue/*red*/*yellow*, and the switches are 99/133 blue, 134/135 red, 136/137 yellow. We list them in maps rather than computing a colour from the number.
- **Two messages per colour.** Doors say *"…to open this door"* (`PD_BLUEK`), switches *"…to activate this object"* (`PD_BLUEO`).
- **A refused switch isn't used up.** `EV_DoLockedDoor` returns 0, so `P_ChangeSwitchTexture` isn't called: the S1 switch keeps its special for when you come back with the key.
- **Keys and net games.** Keys stay on the floor in any net game (co-op or deathmatch), but in deathmatch they never spawn at all (`MF_NOTDMATCH`, Lesson 35a). Vanilla's `P_SpawnPlayer` also hands every player all six cards in deathmatch. We don't spawn deathmatch players yet (they need random deathmatch starts), so that line waits for them.
- **The message is never cleared yet.** Vanilla's HUD shows `player->message` for about 4 seconds and then forgets it (Lesson 49). Until then our overlay shows the last one forever.
- **No sounds.** The *oof* of a refused lock, and the door's own opening sound, come with Lesson 53.

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/sim/items.ts` (`it_*`, `NUMCARDS`) | `card_t` (doomdef.h) |
| `src/core/sim/player.ts` (`cards`, `message`) | `player_t.cards`, `player_t.message` (d_player.h) |
| `src/core/sim/interaction.ts#giveCard` | `P_GiveCard` (p_inter.c) |
| `src/core/sim/interaction.ts#touchSpecialThing` (key rows) | `P_TouchSpecialThing` (p_inter.c), `SPR_BKEY` … `SPR_RSKU` |
| `src/core/sim/specials/doors.ts#evVerticalDoor` (the lock) | `EV_VerticalDoor` (p_doors.c), its opening `switch` |
| `src/core/sim/specials/doors.ts#evDoLockedDoor` | `EV_DoLockedDoor` (p_doors.c) |
| `src/core/sim/specials/use.ts#useSpecialLine` (99, 133–137) | `P_UseSpecialLine` (p_switch.c) |
| the refusal strings | `PD_BLUEK` … `PD_YELLOWO` (d_englsh.h) |

## Try it

```sh
npm run test:e2e -- keys                                          # MAP04: refused, key, opened; both screenshots
npm test -- src/core/sim/specials/doors.freedoom.test.ts -t MAP04 # the same trip in Node, printed
npm test -- src/core/sim/specials/doors.test.ts src/core/sim/specials/use.test.ts src/core/sim/interaction.test.ts
npm run dev                                                       # pick MAP04: the blue door is west of the start
```

The Node version of the trip:

```
refused: "You need a blue key to open this door"
keycard picked up after 13 tics of walking
door opens 92 units in 46 tics
```

The overlay along the way:

```
keys      none
message   You need a blue key to open this door
...
keys      blue card
```

From 168 units back, before and after (each checked against core's framebuffer hash):

![MAP04's blue door, shut: the player has no blue key](img/40c-blue-door-shut.png)

![The same view after picking up the blue keycard and using the door: open onto the courtyard](img/40c-blue-door-open.png)

## Quiz (optional)

1. You're holding the blue *skull* key and use a door with special 26 (a blue door). Does it open? Why did id let either key work?
   <details><summary>Answer</summary>Yes: the check is `cards[it_bluecard] || cards[it_blueskull]`. Lock colours are what matter. Card and skull are two looks for the same colour, so a level designer can use skulls for atmosphere without needing a second set of door specials.</details>

2. A friend opens a blue door (26) and walks through. You don't have the blue key, and press use on it while it's still rising. What happens, and why?
   <details><summary>Answer</summary>Nothing happens to the door, and you get *"You need a blue key to open this door"*. The lock check is the very first thing in `EV_VerticalDoor`, before the code that turns a moving door round. Without the key you never reach it, so you can't slam it shut in front of your friend.</details>

3. An imp chasing you walks into a door with special 32 (blue, stays open). `P_UseSpecialLine` lets monsters use 32. Does the door open?
   <details><summary>Answer</summary>No. Monsters are *allowed to try* 1 and 32–34. But the lock check asks `thing->player` for keys, finds NULL (a monster has no player) and returns. Only special 1 actually opens for monsters.</details>

4. Why does a refused S1 locked switch (133) keep working later, when an S1 switch whose door was already moving also stays usable? What do the two cases have in common?
   <details><summary>Answer</summary>In both, `EV_DoLockedDoor`/`EV_DoDoor` returns false, and `P_UseSpecialLine` only calls `P_ChangeSwitchTexture` (which flips the texture and clears an S1 special) when it returns true. "Did nothing" and "used up" are tied together: a switch is only spent if it did something.</details>

5. In a co-op game, why does a picked-up key stay on the floor, while in single player it's removed? What would go wrong otherwise?
   <details><summary>Answer</summary>Each player has their own `cards[]`, and doors check the player who uses them. If the first player took the only blue key, the others could never open blue doors themselves (and if the first player died, the key would be gone for good). Leaving it on the floor lets everyone pick up their own copy.</details>

## Further reading

- linuxdoom-1.10 `p_doors.c` (`EV_VerticalDoor`, `EV_DoLockedDoor`), `p_inter.c` (`P_GiveCard`, `P_TouchSpecialThing`), `p_switch.c` (`P_UseSpecialLine`), `d_englsh.h` (the `PD_*` messages), `p_mobj.c` (`P_SpawnPlayer`, the deathmatch cards).
- Doom Wiki: "Keys", "Linedef type" (the locked door rows), "Doors".
