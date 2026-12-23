# Lesson 53a: Sound effects

**Goal:** Decode DMX sound lumps and play them through WebAudio when the sim emits sound events.
**Branch:** lesson/53a-sound-effects · **Date:** 2026-12-23

## Observable outcome

Run `npm run dev`, press a key and start a game. Guns bang, doors rumble and pickups chime.

`npm test -- weapons` prints the sounds a few pistol shots make, and `npm run test:e2e -- sound` checks that a shot reaches the browser's audio output.

## In plain English

Until now the game has been a silent film. This lesson adds the sound track. The game itself never plays anything: like a script with "door creaks" written in the margin, it only notes which sounds should happen and where. Somebody else, the browser, reads the notes and plays them. Keeping the two apart means the game can still run where there are no speakers, such as in a test or on a server.

## Key concepts

- **Sample**: one measurement of how far a speaker should be pushed, taken thousands of times a second. A sound is a long list of them.
- **Sample rate**: how many samples make one second. 11,025 is typical here; a CD has 44,100.
- **DMX**: the sound library the original used, and so the name of its sound format.
- **Sound event**: a note from the game saying "this sound, from here".
- **Autoplay policy**: browsers won't let a page make noise until you've pressed a key or clicked.

## The problem

A second of CD sound took 176 KB, in a game that had to run in 4 MB. So sounds are kept small: one channel, one byte a sample and a low sample rate, about 11 KB a second. Playing them was a job for the sound card and a bought-in library (DMX), so the game was already split the way ours is: it says what to play, and something else plays it.

## The idea

```mermaid
sequenceDiagram
  participant S as the sim (core)
  participant G as Game
  participant B as the browser
  participant W as WebAudio
  B->>G: tick(cmd)
  G->>G: sounds = []
  G->>S: run the tic
  S->>G: startSound(world, player's body, "pistol")
  G-->>B: sounds: [{ sfx: "pistol", origin }]
  B->>B: decode DSPISTOL (first time only)
  B->>W: play its buffer
```

A sound lump, byte by byte:

```
offset  0      2       4            8                24                       8+n-16      8+n
        ┌──────┬───────┬────────────┬────────────────┬────────────────────────┬───────────┐
        │ 3    │ rate  │ n: samples │ 16 of padding  │ the sound, 1 byte each │ 16 more   │
        └──────┴───────┴────────────┴────────────────┴────────────────────────┴───────────┘
         u16    u16     u32                            128 is silence
```

## Plan

- [x] Decode a sound lump
- [x] The sounds' names, and `startSound`
- [x] Weapons and missiles
- [x] Doors and pickups
- [x] `Game#sounds`: a tic's worth at a time
- [x] The WebAudio player, the unlock, and the e2e spec

## What we built

**`src/core/audio/dmx.ts`** (test: `dmx.test.ts`) reads one sound out of the WAD. `decodeDmx` checks the header and hands back the sample rate and the samples, minus the 16 bytes of padding at each end:

```ts
if (count < 2 * PADDING || HEADER + count > lump.length) throw new Error(...);
return { rate, samples: lump.subarray(HEADER + PADDING, HEADER + count - PADDING) };
```

`subarray` is a view, not a copy, so decoding costs nothing. `loadSound(wad, 'pistol')` finds the lump by name: `DS` and then the name, `DSPISTOL`.

**`src/core/audio/sounds.ts`** (test: `sounds.test.ts`) is the list of sounds, and how the game asks for one:

```ts
export function startSound(world, origin: SoundOrigin | null, sfx: SfxName): void {
  world.sounds.push({ sfx, origin });
}
```

That's all "making a sound" is in core. `SfxName` is a union of the real names, so a typo doesn't compile. `origin` is the thing itself rather than a copy of its position, because Lesson 54 will follow it as it moves. `null` means "in your own head".

**The callers.** Each sits where vanilla's `S_StartSound` does:

| Where | Sounds |
|---|---|
| `weapons.ts`, `pspr.ts` | every gun, the super shotgun's reload, the chainsaw's four, a punch that lands |
| `missiles.ts` | launch and explosion, from the thing table (`seesound`, `deathsound`) |
| `specials/doors.ts` | opening and closing, normal and blazing; the grunt at a locked door |
| `specials/use.ts` | the grunt at a wall |
| `interaction.ts` | pickups: `itemup`, `wpnup` for a weapon, `getpow` for the big ones |

A door has no body to be the origin, so each sector gets a `soundorg`, the middle of its bounding box (`groupLines.ts`).

**`Game#sounds`** (`Game.ts`) is the last tic's list. `tick` starts by emptying it, so a game nobody is listening to doesn't pile up events for ever.

**`src/platform/browser/audio.ts`** (test: `audio.test.ts`, with a stand-in for WebAudio) plays them. `SoundPlayer` decodes a sound the first time it's needed, turning bytes centred on 128 into the −1 to 1 that WebAudio wants:

```ts
buffer.getChannelData(0).set(Float32Array.from(sound.samples, (b) => (b - 128) / 128));
```

The buffer keeps the sound's own rate, and the browser resamples it to whatever the speakers use. A missing or broken sound is silence and a console warning, never a crash.

**The unlock** (`main.ts`): the first key press or click calls `speakers.unlock()`, which creates the `AudioContext`. Sounds asked for before that are dropped.

`e2e/sound.spec.ts` checks it end to end: locked, then a key, then a shot. It taps the last connection before the speakers and checks the signal there isn't flat.

## Gotchas & vanilla quirks

- **The chaingun's last bullet sounds twice.** `A_FireCGun` plays its bang before it checks for ammo, and each burst is two shots. With one bullet left, the second shot is a bang and nothing else.
- **A blazing door shuts twice.** It plays `bdcls` as it starts down and again when it lands. A normal door only plays its sound at the start.
- **The chaingun has no sound of its own.** It borrows the pistol's. (Vanilla's table has a `chgun` that nothing plays, so we left it out.)
- **`'0'` isn't a sound.** Some rows of our thing table had the text `'0'` where vanilla has the number 0, "none". Giving the columns the type `SfxName | null` made the compiler find them.
- **Different rates.** Freedoom's sounds aren't all 11,025 Hz: most are 22,050 and one is 44,100. Read the rate from the lump, never assume it.
- **Dropped, not queued.** Saving up sounds while the page is locked would set them all off together at the first key press.
- **Not here yet.** Everything is equally loud from everywhere, and any number of sounds can overlap: that's Lesson 54. Vanilla also nudges each sound's pitch at random in its code; we leave that out. Monsters, lifts, switches and menus are still silent: that's 53b.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/audio/dmx.ts#decodeDmx` | `getsfx` (i_sound.c) |
| `src/core/audio/sounds.ts#SFX_NAMES` | `S_sfx` (sounds.c) |
| `src/core/audio/sounds.ts#startSound` | `S_StartSound` (s_sound.c) |
| `src/platform/browser/audio.ts#SoundPlayer` | `I_StartSound` (i_sound.c) |
| `src/core/map/groupLines.ts` (`soundorg`) | `P_GroupLines` (p_setup.c) |

## Try it

- `npm run dev`, press a key, start a game and fire. Try a door, then a wall, then pick something up. `?sound=0` keeps it quiet.
- `npm test -- src/core/sim/weapons` prints a second of holding the pistol's trigger:

```
tic  5  pistol  from (64, 64)
tic 19  pistol  from (64, 64)
tic 33  pistol  from (64, 64)
```

- `npm run test:e2e -- sound` checks the unlock and the signal.
- In the browser console, `__mcpDoom.audio()` lists the last sounds played.

## Quiz (optional)

1. Why does the sim push `{ sfx, origin }` onto a list instead of calling a "play" function?
   <details><summary>Answer</summary>Core has to run where there are no speakers (tests, a server, an agent's game) and can't touch the browser. A list of plain data works everywhere, and a test can simply read it.</details>

2. What would you hear if the decoder treated a byte of 0 as silence instead of 128?
   <details><summary>Answer</summary>Every sound would be pushed to one side: a click as it starts and another as it ends, and distortion in between, since "silence" at 128 would now hold the speaker halfway out.</details>

3. What goes wrong if every sound is played at 11,025 Hz, whatever its lump says?
   <details><summary>Answer</summary>A 22,050 Hz sound would play at half speed and an octave low. The rate is how you know how long the list of samples should take.</details>

4. Why does `tick` empty the list at the start rather than the platform emptying it after playing?
   <details><summary>Answer</summary>So nobody has to. A headless game that ignores sounds would otherwise collect them for ever, and the list always means the same thing: the last tic's sounds.</details>

5. Why does a pickup's chime have a null origin when the item has a perfectly good position?
   <details><summary>Answer</summary>It's feedback for the player, not a noise in the world: it should always be at full volume and in the centre. The item is also about to be removed, so it would be a poor thing to follow.</details>

## Further reading

- Doom Wiki: *Sound*, *Sound effects*.
- *The Unofficial Doom Specs*, section 6: sound lumps.
- MDN: *Web Audio API*, *Autoplay guide*.
