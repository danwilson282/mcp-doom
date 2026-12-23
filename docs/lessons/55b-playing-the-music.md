# Lesson 55b: Playing the music

**Goal:** Play the note events with a simple WebAudio synth.
**Branch:** lesson/55b-playing-the-music · **Date:** 2026-12-23

## Observable outcome

`npm run dev`, then press a key: the title plays its tune, and each level plays its own. `npm run test:e2e -- music` checks that music reaches the speakers.

## In plain English

Last lesson gave us the sheet music. Now we need a band and a conductor. The band is a *synthesiser*: code that makes sounds out of simple waves instead of recordings. The conductor reads the list of notes and tells the band what to play and when. It gives its instructions about half a second early, so a slow moment in the game doesn't make the music stumble.

## Key concepts

- **Sequencer**: the conductor. It walks the event list and hands each event on, with the time to do it.
- **Audio clock**: the sound hardware's own clock (`AudioContext.currentTime`). It never slips, unlike a timer in JavaScript.
- **Look-ahead**: how far ahead of that clock the sequencer works.
- **Oscillator**: makes a repeating wave. Its speed is the pitch, its shape the character of the sound.
- **Envelope**: how a note's loudness changes, from being struck to dying away. It's most of what makes a piano not an organ.

## The problem

In 1993 a hardware timer interrupted the CPU 140 times a second, whatever it was doing, to give the sound card its next notes. A web page has no such thing. `setTimeout` runs when the page is free, and drawing a frame or loading a level makes it late. Ears notice a note that's 20 ms out.

## The idea

```mermaid
flowchart LR
  G["Game#music<br/>which song (core)"] --> P["MusicPlayer<br/>finds and starts it"]
  P --> Q["Sequencer<br/>works half a second ahead"]
  Q -- "event + exact time" --> Y["SimpleSynth<br/>waves and envelopes"]
  Y --> K["speakers"]
```

```mermaid
sequenceDiagram
  participant T as Timer (uneven)
  participant Q as Sequencer
  participant A as Audio clock (exact)
  T->>Q: pump at 10.00 s
  Q->>A: notes for 10.0 to 10.5 s
  T->>Q: pump at 10.10 s
  Q->>A: notes for 10.5 to 10.6 s
  Note over T: a level loads: 300 ms late
  A->>A: keeps playing what it was given
  T->>Q: pump at 10.50 s
  Q->>A: notes for 10.6 to 11.0 s
```

## Plan

- [x] Which song the game wants
- [x] The sequencer
- [x] The synth
- [x] In the browser

## What we built

**`src/core/game/Game.ts`** (test: `Game.test.ts`) says which song should be on. `Game#music` is just a name and whether it repeats. It changes when a level, the intermission, a story text or the title starts:

```ts
if (lump !== (this.music?.lump ?? null)) this.music = lump === null ? null : { lump, looping };
```

The `if` is the whole of vanilla's rule: asking for the song that's already on does nothing. That's why dying doesn't restart the music.

**`src/platform/browser/sequencer.ts`** (test: `sequencer.test.ts`) is the conductor. A timer calls `pump` about ten times a second, and it hands over every event due in the next half second:

```ts
this.origin = Math.max(this.origin, now - time);
const when = this.origin + time;
if (when > now + LOOKAHEAD) return;
this.synth.play(event, when);
```

The first line is for when the page is stuck for longer than half a second. It moves the rest of the song later. Without it, every missed note would play at once.

Pausing has a catch: the conductor is ahead of the listener. So it silences the synth, notes the *listener's* place, and hands the notes after it over again on resuming.

**`src/platform/browser/simpleSynth.ts`** (test: `simpleSynth.test.ts`) is the band. General MIDI lists its 128 instruments in families of 8, so there are 16 sounds, plus one for distorted guitar. Each is a wave shape and an envelope:

```ts
envelope.gain.linearRampToValueAtTime(peak, when + timbre.attack);
envelope.gain.setTargetAtTime(peak * timbre.sustain, when + timbre.attack, timbre.decay);
```

Drums have no pitch to speak of, so they're made from noise: a short hiss is a hi-hat, a longer one a cymbal. The bass drum and toms are a wave whose pitch falls quickly.

**`src/platform/browser/music.ts`** (test: `music.test.ts`) joins the two halves. It compares the game's song with the one that's on, finds the lump, and pauses when the game does.

## Gotchas & vanilla quirks

- **Guitars bend a whole octave.** A pitch bend normally reaches 2 semitones. Nearly every Freedoom song first asks for 12, using controllers 101, 100 and 6. Ignore those and all the slides are wrong.
- **The title's tune plays once.** Vanilla starts it with `S_StartMusic`, which doesn't loop. After it, the title is quiet until recorded games play there (Lesson 57).
- **Nothing sounds until you press a key or click.** Browsers insist. The song then starts from its beginning.
- **The music waits with the game:** on P, and in a hidden tab, where the game gets no frames. An open menu doesn't stop it, as in vanilla.
- **Music can't affect the sim.** It uses decimals, `Math.random` (for the drums' noise) and a real clock, all banned in core. The game only says which song it wants.
- **Not built:** vibrato, reverb and chorus, a volume slider, and the parade after MAP30 with its own song.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/game/Game.ts#music`, `changeMusic` | `mus_playing`, `S_ChangeMusic`, `S_StartMusic` (s_sound.c) |
| `src/platform/browser/music.ts#MusicPlayer` | `I_PlaySong`, `I_PauseSong`, `I_StopSong` (i_sound.c) |
| `src/platform/browser/sequencer.ts` | the DMX library's timer (closed source) |
| `src/platform/browser/simpleSynth.ts` | the sound card's synthesiser chip |

## Try it

- `npm run dev`, then press any key. Start a game, finish a level, die: listen for what changes the music and what doesn't.
- `?music=0` leaves the music out. `?sound=0` turns everything off.
- In the browser console, `__mcpDoom.music()` shows the song the game wants and the one that's playing.
- `npm run test:e2e -- music` plays real songs through the synth at full speed and measures them. Full scale is 1, and more than that distorts:

```
MAP01  D_RUNNIN  peak 0.29  average 0.055
MAP02  D_STALKS  peak 0.13  average 0.023
MAP15  D_RUNNI2  peak 0.35  average 0.077
```

It also checks the tuning: note 69 comes out at 440 Hz.

## Quiz (optional)

1. Why not use `setTimeout` for each note?
   <details><summary>Answer</summary>It runs when the page is free, not when you asked. A slow frame would delay a note by tens of milliseconds, and ears notice. The audio clock is exact, so we use a timer only to hand over notes in advance.</details>

2. What would be better, and what worse, with a look-ahead of five seconds?
   <details><summary>Answer</summary>The page could be stuck for five seconds without a gap in the music. But each pump, pause and change of song has more to cancel or do again, and anything decided late (a volume slider, say) would take five seconds to be heard, unless it bypassed the queue.</details>

3. The page freezes for three seconds. What do you hear, and what would you hear without the line that moves `origin`?
   <details><summary>Answer</summary>Half a second more music, a gap, then the song carries on from where it stopped. Without the line, three seconds' worth of late notes would all play at once.</details>

4. You die and start the level again. Why doesn't the music restart, and why does the synth never have to know?
   <details><summary>Answer</summary>Starting the level asks for its song, and asking for the one that's on does nothing. `Game#music` stays the same object, so the player sees no change and tells the synth nothing.</details>

5. A piano and an organ play the same note equally loud. What makes them sound different here?
   <details><summary>Answer</summary>The wave's shape (a soft triangle or a buzzy square), and above all the envelope: the piano's note dies away while it's held, and the organ's stays.</details>

## Further reading

- Chris Wilson, *A Tale of Two Clocks*: the look-ahead scheduling used here.
- Doom Wiki: *Music*.
