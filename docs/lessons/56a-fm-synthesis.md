# Lesson 56a: FM synthesis with GENMIDI

**Goal:** Read the WAD's instrument bank, and turn one of its instruments into sound with FM synthesis.
**Branch:** lesson/56a-fm-synthesis · **Date:** 2026-12-23

## Observable outcome

`npm test -- genmidi fmVoice` prints a real instrument's settings, and a table of the overtones that modulation adds to a plain tone. You'll hear it in Lesson 56b.

## In plain English

The WAD comes with recipes for its instruments, written for the sound chip in a 1993 PC. That chip made rich sounds cheaply by letting one wave wobble another, very fast. This lesson reads the recipes and builds one such pair of waves: a single player for the band. Without it, the music is played on instruments we made up.

## Key concepts

- **FM synthesis** (frequency modulation): one wave pushes another's position back and forth. Slowly, that's vibrato. Hundreds of times a second, it's a new sound.
- **Operator**: one wave with its own pitch, loudness and envelope. The chip has 18.
- **Carrier and modulator**: a pair of operators. You hear the carrier; the modulator wobbles it.
- **Overtones**: the fainter, higher tones inside a note. Their mix is what makes a trumpet not a flute.
- **Envelope**: how loudness changes over a note: attack, decay, sustain, release.
- **Decibels**: loudness counted so that adding 6 doubles the wave's height.

## The problem

Recordings of 175 instruments would have filled a 4 MB PC, and mixing them would have kept a 386 busy. The Yamaha OPL2 chip on the sound card needed only a recipe, 36 bytes an instrument, and made the sound itself. It had to be cheap too, so it has no multiplier: it works in decibels, where turning something down is an addition.

## The idea

```mermaid
flowchart LR
  F["feedback"] --> M
  M["modulator<br/>wave × envelope"] -- "pushes the position" --> C["carrier<br/>wave × envelope"]
  M -. "its own last output" .-> F
  C --> O["what you hear"]
```

```mermaid
stateDiagram-v2
  [*] --> Attack: key on
  Attack --> Decay: at its loudest
  Decay --> Sustain: at the sustain level
  Sustain --> Release: key off
  Attack --> Release: key off
  Decay --> Release: key off
  Release --> [*]: silent
```

One instrument is 36 bytes:

```
 flags  tune  drum note │ voice 1 (16 bytes)                          │ voice 2 (the same)
   2     1       1      │ modulator 6 · feedback 1 · carrier 6 · 0 · note offset 2
```

## Plan

- [x] The recipe book: `GENMIDI`
- [x] One operator: its waves, pitch and envelope
- [x] Two operators: a voice

## What we built

**`src/core/audio/genmidi.ts`** (test: `genmidi.test.ts`) reads the recipe book. There are 128 ordinary instruments and 47 drums. A recipe is mostly the chip's own settings, squeezed into bytes, and `readOperator` pulls them apart:

```ts
attack: attackDecay >> 4,
decay: attackDecay & 15,
```

Most instruments are *layered*: a note plays two voices, slightly out of tune with each other, which sounds fuller.

**`src/platform/browser/opl/operator.ts`** (test: `operator.test.ts`) is one wave. Everything about its loudness is counted as "how far below full", in decibels, so combining the envelope, the volume and the wave is one addition:

```ts
const total = log + down;
const height = total >= WAVE_SILENCE ? 0 : EXP[total & 255]! >> (total >> 8);
```

`EXP` turns the sum back into a height, once, at the end. The chip keeps only a quarter of a sine. The other three quarters are that one mirrored and turned over, and so are most of the eight wave shapes.

The envelope climbs quickly and then more slowly in its attack, and falls in a straight line after it. "Straight" is in decibels, which to our ears is a steady fade.

**`src/platform/browser/opl/fmVoice.ts`** (test: `fmVoice.test.ts`) is two operators. This line is all there is to FM:

```ts
settings.additive ? this.last + this.carrier.next(0, lfo) : this.carrier.next(this.last, lfo);
```

The modulator's sample isn't added to the sound. It moves the point where the carrier reads its wave.

## Gotchas & vanilla quirks

- **`level` means quieter.** It counts how far a wave is turned *down*, so 0 is full.
- **The modulator's volume isn't volume.** Turn it down and the note gets plainer, not quieter. That matters in 56b, when a channel's volume changes.
- **Eight wave shapes, not four.** The OPL2 has the first four. Freedoom's bank also uses the other four, which came with its successor, the OPL3.
- **A multiple of 11 is really 10,** 13 is 12 and 14 is 15. The chip's table has gaps.
- **Tuning works together with the note offset.** The distortion guitar's second voice moves up 2 semitones and down 1.91, which leaves it a hair sharp.
- **Simplified:** the real chip moves its envelope in whole steps on a shared timer, and ours moves a fraction every sample. The timing is the same on average. The chip's separate drum mode isn't built.
- **Not heard yet.** The game still plays the simple synth from Lesson 55b.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/audio/genmidi.ts#parseGenMidi` | the DMX library, which is handed the `GENMIDI` lump (closed source) |
| `src/platform/browser/opl/operator.ts#Operator` | one of the YM3812 chip's 18 operators |
| `src/platform/browser/opl/fmVoice.ts#FmVoice` | one of its 9 channels |

## Try it

`npm test -- genmidi` prints a real recipe:

```
30 "Distortion Guitar", two voices, the second tuned by -1.91 semitones
voice 1: feedback 5, notes moved by -12
  modulator  ×1   wave 0  level − 0.00 dB  attack 8  decay 1  sustain 15  release 7  fades
  carrier    ×4   wave 2  level − 3.75 dB  attack 15  decay 0  sustain 15  release 7  fades
voice 2: feedback 6, notes moved by 2
  modulator  ×0   wave 0  level − 0.00 dB  attack 8  decay 1  sustain 15  release 7  fades
  carrier    ×0   wave 3  level − 3.75 dB  attack 15  decay 0  sustain 15  release 7  fades
```

`npm test -- fmVoice` prints what a modulator does to a plain tone. ×1 is the note, and the rest are its overtones:

```
modulator      ×1   ×2   ×3   ×4   ×5   ×6   ×7   ×8
−47 dB       100%   5%   0%   0%   0%   0%   0%   0%
−24 dB        23%  63%  23%   7%   1%   0%   0%   0%
−18 dB        79%  62%  34%  38%  14%   5%   1%   0%
−12 dB        50%  18%  60%  41%   4%  53%  20%  18%
− 6 dB        33%   6%  40%  15%  42%  19%  13%   8%
− 0 dB        22%   2%  25%   4%  30%   8%  31%   9%
```

And two instruments, three moments held and two let go:

```
piano:   46%  35%  27%  21%   3%
organ:   58%  52%  52%  52%   6%
```

`npm test -- operator` draws the eight wave shapes.

## Quiz (optional)

1. Why does the chip count loudness in decibels?
   <details><summary>Answer</summary>Turning a wave down means multiplying, and a multiplier would have made the chip bigger and dearer. In decibels, turning down is adding. One small table turns the total back into a height at the end.</details>

2. What would you hear if the modulator wobbled the carrier only six times a second?
   <details><summary>Answer</summary>Vibrato: the same tone, its pitch swaying. Only when the wobble is as fast as the notes themselves does the ear stop following it and hear a different sound.</details>

3. A brass note starts bright and turns mellow. How can one FM voice do that?
   <details><summary>Answer</summary>The modulator has an envelope of its own. As it fades, it pushes less, so there are fewer overtones. The brightness fades without the note getting quieter.</details>

4. Someone turns a guitar down by turning down both of its operators. What goes wrong?
   <details><summary>Answer</summary>It gets quieter and also loses its bite, because the modulator's level decides the overtones. Only the carrier should be turned down, unless the two are simply added together.</details>

5. Why do layered instruments play their second voice slightly out of tune?
   <details><summary>Answer</summary>Two identical voices would only be louder. Slightly apart, they drift in and out of step, which sounds like more than one player.</details>

## Further reading

- Doom Wiki: *GENMIDI*, *OPL emulation*.
- The YM3812 application manual (Yamaha).
- John Chowning, *The Synthesis of Complex Audio Spectra by Means of Frequency Modulation* (1973).
