# Lesson 55a: Reading the music: MUS & MIDI

**Goal:** Turn a music lump, MUS or MIDI, into one list of timed note events.
**Branch:** lesson/55a-mus-and-midi · **Date:** 2026-12-23

## Observable outcome

`npm test -- src/core/audio/music` prints the opening of MAP01's music from Freedoom as a readable list: which instrument, which note, and when. You'll hear it in Lesson 55b.

## In plain English

The game's music isn't stored as a recording. It's stored as sheet music: "piano, play middle C now; let go half a second later". That's why a four-minute tune fits in a few dozen kilobytes. This lesson learns to read the sheet music. Two notations turn up in WADs, so we read both and write them out as one simple list, which next lesson's synthesiser can play without caring where it came from.

## Key concepts

- **Event**: one instruction with a time, such as "start note 60 on channel 2".
- **Channel**: one player in the band. There are 16, each with one instrument at a time.
- **Program**: which instrument a channel plays, from a standard list of 128 (*General MIDI*).
- **MIDI**: the standard way to write music as events, from 1983.
- **MUS**: a smaller cousin of MIDI, made for this game.
- **Delta time**: how long to wait after the last event, instead of the time since the start. Small numbers, so fewer bytes.

## The problem

Four minutes of CD-quality sound is 40 MB, ten times a 1993 PC's whole memory. Sound cards had a synthesiser chip on them, so the game only had to say which notes to play. MIDI already did that, but the game's makers wanted the files smaller still, and quicker for a 386 to read, so they had their own version: MUS.

## The idea

```mermaid
flowchart LR
  A["MUS lump<br/>commercial WADs"] --> M["parseMus"]
  B["MIDI lump<br/>Freedoom"] --> D["parseMidi"]
  M --> E["Song: events with<br/>times in seconds"]
  D --> E
  E --> S["Lesson 55b:<br/>sequencer and synth"]
```

One MUS event:

```
  bit   7      6 5 4    3 2 1 0
      ┌──────┬────────┬─────────┐   then its data (0–2 bytes),
      │ last │  type  │ channel │   then, only if "last" is set,
      └──────┴────────┴─────────┘   how long to wait: 1/140ths of a second
```

"Last" means *last of the events at this moment*. A chord is three events with one wait at the end, so notes that sound together don't each spend a byte saying "zero later", as they do in MIDI.

## Plan

- [x] MUS: the header, the events, the waits
- [x] MIDI: tracks, running status, tempo
- [x] One tune, both ways
- [x] Which lump each level plays, and every lump in Freedoom

## What we built

**`src/core/audio/music.ts`** (test: `music.test.ts`) says what a song is once it's been read: a list of events, each with a time in seconds, and the song's length.

```ts
export type MusicEvent = MusicAction & { readonly time: number; readonly channel: number };
```

There are five actions: start a note, let it go, change instrument, turn a knob (volume, left and right, the sustain pedal) and bend the pitch. `loadSong` looks at a lump's first four bytes to pick the parser. `levelMusic` says which lump a level plays.

**`src/core/audio/mus.ts`** (test: `mus.test.ts`) reads the original's own format. The loop is the whole idea:

```ts
if (action) events.push({ time: ticks / TICKS_PER_SECOND, channel: midiChannel(channel), ...action });
if (byte & 0x80) ticks += readWait(r);
```

The clock only moves when an event says it's the last of its moment. MUS saves bytes in other ways too: a note only carries a volume when it differs from the channel's last one.

**`src/core/audio/midi.ts`** (test: `midi.test.ts`) reads standard MIDI files. They're harder in two ways:

- **Tracks.** Each instrument usually has its own list, all playing at once. We read them all into one pile and sort it by time. The sort keeps the order of events that share a moment, which matters: an instrument has to be chosen *before* its first note.
- **Tempo.** Times are in fractions of a beat, and the length of a beat can change mid-song. So we walk the sorted list and start measuring again from each change:

```ts
time = since.time + ((e.tick - since.tick) * tempo) / (division * 1_000_000);
```

The strongest test writes one tune in both formats and expects the very same song from each.

## Gotchas & vanilla quirks

- **Freedoom has no MUS at all.** Every music lump in both WADs is a MIDI file, although the lumps have the original's names. MUS is tested only with lumps we made ourselves.
- **MIDI is big-endian**, unlike everything else in a WAD. `BinaryReader` reads little-endian numbers, so `midi.ts` builds its own from single bytes.
- **Drums live on different channels:** 15 in MUS, 9 in MIDI (musicians count from 1 and call it 10). Channels 9 to 14 in MUS move up one to make room.
- **Running status.** An event of the same kind as the last may leave out its first byte. You can tell because only first bytes have the top bit set.
- **A note at volume 0 means "let go".** It lets a MIDI file use running status for a whole run of notes.
- **Episode 4 borrows its music.** It was added later, and `S_Start` has a list of older songs for it. Freedoom has `D_E4M1` and so on, which this list never plays.
- **Seconds are ordinary decimals here.** The fixed-point rule protects the sim, and music never touches it.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/audio/mus.ts#parseMus` | the DMX library's MUS player (closed source; written from the format spec) |
| `src/core/audio/midi.ts#parseMidi` | none: vanilla plays MIDI lumps through DMX too |
| `src/core/audio/music.ts#levelMusic` | the first half of `S_Start` (s_sound.c), and `S_music` (sounds.c) |
| `src/core/audio/music.ts#loadSong` | `S_ChangeMusic`'s lump lookup (s_sound.c), `I_RegisterSong` (i_sound.c) |

## Try it

`npm test -- src/core/audio/music` prints the start of MAP01's music. Freedoom's song has two guitars (29 and 30), a bass (34), an organ (18) and some synth leads (80 and 81):

```
D_RUNNIN: 8758 events, 83.5 seconds
  0.000s  ch  8  instrument 29
  0.000s  ch 10  instrument 29
  0.000s  ch  1  instrument 18
  0.000s  ch  5  instrument 81
  0.000s  ch  7  instrument 0
  0.000s  ch  3  instrument 81
  0.000s  ch  6  instrument 80
  0.000s  ch  2  instrument 30
  0.000s  ch  9  instrument 0
  0.000s  ch  0  instrument 34
...
  0.000s  ch  9  drum 36 at 124
  0.000s  ch  0  play C2 at 124
  0.185s  ch  0  stop C2
  0.250s  ch  9  stop 36
  0.261s  ch  9  drum 42 at 112
  0.261s  ch  0  play C2 at 124
  0.380s  ch  9  stop 42
  0.446s  ch  0  stop C2
  0.522s  ch  9  drum 36 at 124
  0.522s  ch  0  play C2 at 124
  0.707s  ch  0  stop C2
  0.772s  ch  9  stop 36
```

(The test's own list also shows the instruments being set once more at the very end of the song.)

The same test reads the music of every level in both Freedoom WADs. It checks that events are in order and that every note is let go. The rest of the music (title, intermission, finale) is read too, and must have notes in it.

## Quiz (optional)

1. MUS puts a wait only after the last event of a moment. What does that save, compared with MIDI?
   <details><summary>Answer</summary>MIDI puts a wait before every event, so a three-note chord carries two waits of zero. MUS uses one spare bit of the event's first byte instead, and spends no bytes on waits that are nothing.</details>

2. A MIDI file's tempo changes halfway through. Why can't we turn each track's ticks into seconds as we read it?
   <details><summary>Answer</summary>The change is usually on a track of its own, but it applies to all of them. Until every track has been read, we don't know how long a beat lasts at each point.</details>

3. What would you hear if we forgot to move MUS's channel 15 to 9?
   <details><summary>Answer</summary>The drums would be played as notes on an ordinary instrument (a plonking piano, say), and whatever was on channel 9 would come out as drums.</details>

4. Why turn both formats into one list instead of having the synthesiser understand each?
   <details><summary>Answer</summary>The differences are dealt with once, where they can be tested without making a sound. The player only needs to know "at this time, do this", and a third format would only need another parser.</details>

5. Why is it safe for music to use decimals when the rest of core uses fixed point?
   <details><summary>Answer</summary>Fixed point keeps the sim identical on every machine, so a demo replays exactly. Nothing in the sim ever looks at the music, so a tiny rounding difference can't change what happens.</details>

## Further reading

- Doom Wiki: *MUS*, *Music*.
- The *Standard MIDI File* specification, and the *General MIDI* instrument list.
