# Lesson 54: Positional sound & channels

**Goal:** Sounds pan and attenuate by position, with limited channels and priority.
**Branch:** lesson/54-positional-sound · **Date:** 2026-12-23

## Observable outcome

Run `npm run dev` with headphones on. A monster on your left is heard on the left, and quieter when it's far away. Turn round while it growls and the sound moves to the other ear.

`npm test -- src/core/audio/channels` prints the volume and left/right position for places around the listener.

## In plain English

So far every sound has been equally loud and in the middle, as if the whole level were happening inside your head. This lesson puts each sound somewhere: far ones are quieter, and ones to your left come out of the left speaker. It also puts a limit on how many can play at once. Like a radio station with eight presenters' microphones, when a ninth person wants to talk, somebody less important gets cut off.

## Key concepts

- **Attenuation**: getting quieter with distance. Full volume close by, silent beyond 1200 map units.
- **Stereo separation** (*sep*): where a sound sits between the two speakers, from 0 (left) to 255 (right), with 128 in the middle.
- **Channel**: a slot that plays one sound. There are 8.
- **Priority**: how much a sound matters. A *lower* number matters more, like "priority 1".
- **Origin**: whatever made the sound. Each origin gets one sound at a time, as a creature has one mouth.

## The problem

Mixing sounds together means adding up samples thousands of times a second, for every sound playing. A 1993 PC could afford a handful, and a big fight asks for dozens. So the engine needs a cheap way to work out how each one should sound, and a rule for which ones to drop.

## The idea

```mermaid
flowchart TD
  E["a sound event:<br/>sfx, origin"] --> A{"more than 1200<br/>units away?"}
  A -->|yes| X["not heard"]
  A -->|no| O["stop whatever this<br/>origin was playing"]
  O --> F{"a free channel?"}
  F -->|yes| P["play it: volume<br/>and separation"]
  F -->|no| L{"one playing something<br/>no more important?"}
  L -->|yes| K["cut that off"] --> P
  L -->|no| X
  P --> U["every tic: work out<br/>volume and separation again"]
  U --> U
```

Volume against distance:

```
127 ┤━━━━━━┓
    │      ┗━━┓
    │         ┗━━━┓
    │             ┗━━━┓
    │                 ┗━━━┓
  0 ┤                     ┗━━━━━━━
    └──────┬──────────────┬──────
    0     160            1200   map units
```

## Plan

- [x] How a place sounds: volume and separation
- [x] Every sound's priority
- [x] Eight channels: one per origin, and stealing
- [x] Following sounds as things move, and stopping them
- [x] Gain and panning in the browser

## What we built

**`src/core/audio/channels.ts`** (test: `channels.test.ts`) decides what you hear. It only does sums and keeps a list; it never plays anything.

`adjustSoundParams` answers "how does something over there sound from here?" The side is a sine:

```ts
const sep = NORM_SEP - (FixedMul(S_STEREO_SWING, finesine[angle >>> ANGLETOFINESHIFT]!) >> FRACBITS);
```

`angle` is the direction of the sound compared with the way you face. The sine of that is 1 hard left, −1 hard right and 0 ahead or behind. It's scaled by 96, not 128, so the far ear always hears a little. The volume is a straight line down from 127 at 160 units to nothing at 1200.

`SoundChannels` is the eight slots. `start` stops whatever the same origin was playing, then looks for a slot:

```ts
const free = this.channels.indexOf(null);
if (free >= 0) return free;
const channel = this.channels.findIndex((c) => c && SFX_PRIORITY[c.sfx] >= SFX_PRIORITY[sfx]);
```

`update` runs every tic. It frees the slots whose sounds have ended and works out the rest again, so a sound moves as its monster walks and as you turn. That's why events have carried the *thing itself* since Lesson 53a, not a copy of its position.

`hear(game)` puts the two together, once a tic, and silences everything when the level changes.

**`src/core/audio/sounds.ts`**: the list of names became `SFX_PRIORITY`, a table of names and how much each matters. A sound's origin may now also say it's been `removed`.

**`src/platform/browser/audio.ts`** (test: `audio.test.ts`): `SoundPlayer` now has channels, and each sound gets its own short chain of WebAudio nodes:

```ts
source.connect(voice.gain).connect(voice.panner).connect(this.out);
```

Volume 0–127 becomes a gain of 0–1, and separation 0–255 a pan of −1 to 1. It implements `SoundOutput`, four small methods that are all core knows about speakers.

## Gotchas & vanilla quirks

- **None of this can affect the game.** What's audible depends on the speakers, so it stays out of the sim. Monsters hear through a separate system (Lesson 45's sound flood), which doesn't care what you can hear.
- **Walls don't muffle anything.** Only distance and angle count, so a monster behind a wall is as clear as one in front of it.
- **Ahead and behind sound the same.** Two speakers can't tell them apart. Turn a little and you'll know.
- **Map 8 has no maximum distance.** It was meant for the first episode's boss, so you'd hear it across the arena, but the check is only "is this map number 8?", so MAP08 has it too.
- **Pickups cut each other off.** "No origin" is treated like any other origin, so a second chime stops the first.
- **A rocket's explosion is cut short.** Removing a thing stops its sound, and the fireball disappears after about half a second.
- **Equal priority is enough to steal.** With all eight slots busy, a new gunshot cuts off an older one, in slot order rather than by age.
- **Not here:** vanilla's random nudge to each sound's pitch, and the volume slider.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/audio/channels.ts#adjustSoundParams` | `S_AdjustSoundParams` (s_sound.c) |
| `src/core/audio/channels.ts#SoundChannels.start` | `S_StartSoundAtVolume`, `S_getChannel` (s_sound.c) |
| `src/core/audio/channels.ts#SoundChannels.update` | `S_UpdateSounds` (s_sound.c) |
| `src/core/audio/channels.ts#SoundChannels.stop`, `stopAll` | `S_StopSound`, and the loop in `S_Start` (s_sound.c) |
| `src/core/audio/channels.ts#SoundOutput` | `I_StartSound`, `I_UpdateSoundParams`, `I_StopSound`, `I_SoundIsPlaying` (i_sound.c) |
| `src/core/audio/sounds.ts#SFX_PRIORITY` | `S_sfx` (sounds.c) |

## Try it

- `npm run dev` with headphones. Open a door, turn on the spot while it moves, then walk away from it.
- `npm test -- src/core/audio/channels` prints the numbers for a listener facing north:

```
ahead       volume 127  sep 129
left        volume 127  sep  33
right       volume 127  sep 224
behind      volume 127  sep 129
front left  volume 127  sep  61
left, 160   volume 127  sep  33
left, 420   volume  95  sep  33
left, 680   volume  63  sep  33
left, 1191  volume   1  sep  33
left, 1200  not heard
left, 1300  not heard
```

- `npm run test:e2e -- sound` opens a door in MAP01 and measures each side of what reaches the speakers:

| Where the door is | Left | Right |
|---|---|---|
| on your left | 0.32 | 0.07 |
| on your right | 0.06 | 0.32 |
| on your left, about 490 units away | 0.22 | 0.04 |

- In the browser console, `__mcpDoom.audio().channels` shows the eight slots.

## Quiz (optional)

1. Why does each origin get only one sound at a time?
   <details><summary>Answer</summary>It sounds right (a zombie that's hit stops shouting and yelps) and it saves channels. Without it, one busy chaingunner could fill all eight by itself.</details>

2. All eight channels are busy and a boss dies. What happens, and what if it had been a monster muttering?
   <details><summary>Answer</summary>The boss's death has priority 32, which matters more than nearly everything, so it cuts off the first channel playing something no more important. A mutter is 120, the least important of all, so unless a channel is playing another mutter it simply isn't heard.</details>

3. Why does a sound event carry the monster itself and not its x and y?
   <details><summary>Answer</summary>The sound lasts longer than a tic, and the monster moves meanwhile. Each tic asks the same object where it is now. A copied position would leave the growl hanging where it started.</details>

4. Why must the sim never ask "is this sound playing?"
   <details><summary>Answer</summary>The answer depends on the speakers: whether the page is unlocked, how fast the machine is, whether there are speakers at all. If the game acted on it, the same demo would play out differently on different machines.</details>

5. You hear a growl in the middle, neither left nor right. Where could the monster be, and how would you find out without looking round fully?
   <details><summary>Answer</summary>Straight ahead or straight behind: the sine is 0 for both. Turn slightly left. If the sound moves right it's ahead of you; if it moves left it's behind.</details>

## Further reading

- Doom Wiki: *Sound*, *Sound effects*.
- *Game Engine Black Book: DOOM*: the sound chapter.
- MDN: *StereoPannerNode*, *GainNode*.
