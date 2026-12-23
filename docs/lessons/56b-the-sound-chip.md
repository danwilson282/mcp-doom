# Lesson 56b: The OPL2 sound chip

**Goal:** Replace the simple synth with nine FM voices playing the WAD's instruments.
**Branch:** lesson/56b-the-sound-chip · **Date:** 2026-12-23

## Observable outcome

`npm run dev`, then press a key: the music is played by the WAD's own instruments, the way a 1993 sound card did it. Add `?synth=simple` to hear Lesson 55b's synth again and compare.

## In plain English

A 1993 sound card could play only nine voices at once, and most instruments use two for every note. So it's a band of nine players with sheet music written for as many as 25. When a new note comes and everybody's busy, someone has to stop. This lesson writes the rules for who, and puts the band in the browser.

## Key concepts

- **Voice allocation**: which of the nine voices plays a new note, and whose note is cut off when none is free.
- **Layer**: an instrument's second voice, there to make it sound fuller. The first thing to go.
- **Sample**: one height of the wave. The chip makes 49,716 of them a second.
- **Audio thread**: where a browser makes sound, apart from the page, so a slow frame can't interrupt it.
- **AudioWorklet**: a piece of our own code that runs on that thread.
- **Resampling**: turning the chip's 49,716 samples a second into the speakers' 48,000 or 44,100.

## The problem

The chip has nine voices, whatever the song asks for. Freedoom's songs hold up to 25 notes at a time, and layering doubles that. Ignoring notes that don't fit would leave random holes in the tune. So the sound library gave some notes up on purpose, and which ones is part of how the music sounded.

## The idea

```mermaid
flowchart LR
  subgraph Page
    Q["Sequencer<br/>(Lesson 55b)"] --> F["FmSynth"]
  end
  F -- "messages: event + time" --> P
  subgraph Audio thread
    P["BandPlayer<br/>waits for each time, resamples"] --> B["Band<br/>channels, volume, pitch"]
    B --> V["VoicePool<br/>who plays what"]
    V --> N["9 × FmVoice<br/>(Lesson 56a)"]
  end
  N --> S["speakers"]
```

```mermaid
flowchart TD
  A["a note starts"] --> B{"a voice free?"}
  B -- yes --> D["play the first layer"]
  B -- no --> C["give one up: the last that's a second layer<br/>or on as high a channel as any"] --> D
  D --> E{"layered, and<br/>another voice free?"}
  E -- yes --> G["play the second layer"]
  E -- no --> H["do without"]
```

## Plan

- [x] Who plays what: `VoicePool`
- [x] The band: channels, volume, pitch
- [x] On the audio thread
- [x] In the game

## What we built

**`src/platform/browser/opl/voicePool.ts`** (test: `voicePool.test.ts`) knows who's playing what. When all nine are busy, this line picks who stops:

```ts
for (const note of this.notes) if (note.layer || rank(note.channel) >= rank(worst.channel)) worst = note;
```

It gives up one note for each new one, never two. So in a crowded song, new notes often go without their second layer. A freed voice joins the back of the queue, which gives its last note time to fade.

**`src/platform/browser/opl/band.ts`** (test: `band.test.ts`) turns a song's events into orders for the voices: which instrument, how loud, what pitch. Volume only touches the carrier:

```ts
if (additive) this.voices[voice]!.setLevel(level, Math.max(level, modulator.level));
else this.voices[voice]!.setLevel(level);
```

**`src/platform/browser/opl/bandPlayer.ts`** (test: `bandPlayer.test.ts`) does each event on the exact sample it's due, and turns the chip's 49,716 samples a second into the speakers' rate. It draws a straight line between each two samples and reads off the point it needs.

**`src/platform/browser/opl/worklet.ts`** plugs that into the browser's audio thread. It's ten lines with nothing to decide, so it has no unit test: `e2e/music.spec.ts` covers it.

**`src/platform/browser/opl/fmSynth.ts`** (test: `fmSynth.test.ts`) is the page's end. It has the same three methods as Lesson 55b's synth, so the sequencer didn't change at all.

**`src/platform/browser/main.ts`** picks the synth: FM, or the simple one if the WAD has no instruments or the browser can't run the worklet.

## Gotchas & vanilla quirks

- **Everything is an octave up, and then down again.** The original's pitch tables play each note 12 semitones too high, and most instruments have an offset of −12. Copy only one of the two and all the music is wrong.
- **Drums go first.** Channels lose voices from the highest number down, and the library counts drums as channel 15, as MUS does. In a busy song the beat suffers before the tune.
- **A second layer isn't always the first to go.** A later note on as high a channel is given up instead.
- **An instrument's own volume is ignored.** The library writes the note's volume over the carrier's level.
- **Mono.** The OPL2 has one output, so a song's left and right are lost. The simple synth has them.
- **Not vanilla:** we listen to a song's request for wider bends. The original ignores it, and always bends by 2 semitones at most. Freedoom's songs are written for 12.
- **Not built:** the sustain pedal, which the original ignores too, and vibrato from controller 1.
- **A tiny helper cost more than the music.** A function made afresh for each sample took most of the time when measured. Moved out, the whole synth went from 31% of the time available to under 4%.

## Original engine cross-reference

Vanilla's sound library (DMX) is closed source. Its behaviour is known from the Chocolate Doom project, which worked it out by experiment.

| Ours | Original |
|---|---|
| `src/platform/browser/opl/voicePool.ts#VoicePool` | DMX's voice lists; Chocolate Doom's `ReplaceExistingVoice`, `ReleaseVoice` (i_oplmusic.c) |
| `src/platform/browser/opl/band.ts#Band` | Chocolate Doom's `KeyOnEvent`, `SetVoiceVolume`, `FrequencyForVoice` |
| `src/platform/browser/opl/bandPlayer.ts`, `worklet.ts` | the YM3812 chip's clock |
| `src/platform/browser/opl/fmSynth.ts#FmSynth` | `I_PlaySong`'s way in (i_sound.c) |

## Try it

- `npm run dev`, press a key, and listen. Then add `?synth=simple` and compare.
- In the browser console, `__mcpDoom.music()` says which synth is playing.
- `npm test -- opl/band` plays the first four seconds of three real songs. 1 is one voice at its loudest:

```
MAP01  peak 1.89  average 0.30  41 notes, 0 of them cut another off
MAP02  peak 2.56  average 0.62  61 notes, 2 of them cut another off
MAP15  peak 2.74  average 0.76  110 notes, 37 of them cut another off
```

- And how far a carrier is turned down (0 is full, 63 is silent), for a note's volume and its channel's:

```
note \ channel  127  100   64   32    8    1
127               0    6   19   38   57   63
100               6   12   23   41   57   63
64               19   24   32   46   59   63
```

## Quiz (optional)

1. Why does a freed voice go to the back of the queue?
   <details><summary>Answer</summary>A released note is still fading. Using that voice again at once would cut the fade short with a click. At the back, it has as long as possible to finish.</details>

2. A song has its tune on channel 1 and soft chords on channel 12. What happens when it gets busy, and what would happen if the composer had swapped them?
   <details><summary>Answer</summary>The chords lose their notes first, because channels are given up from the highest down. Swapped, the tune would be full of holes. Composers for this library had to know.</details>

3. Why does the synth run on the audio thread and not on the page?
   <details><summary>Answer</summary>It has to deliver samples hundreds of times a second and can't ever be late. The page can: drawing a frame or loading a level holds it up for longer than that.</details>

4. The sequencer still works half a second ahead. Why isn't the audio thread enough by itself?
   <details><summary>Answer</summary>The notes still come from the page, which can be late. Working ahead means the audio thread already has them, with their times, when the page gets stuck.</details>

5. What did it take to swap one synth for another, and why so little?
   <details><summary>Answer</summary>Three methods: play, silence and reset. The sequencer only knows that small interface, not what makes the sound, so it didn't change.</details>

## Further reading

- Chocolate Doom's `i_oplmusic.c` (GPL-2.0-or-later).
- MDN: *Using AudioWorklet*.
- Doom Wiki: *OPL emulation*, *DMX*.
