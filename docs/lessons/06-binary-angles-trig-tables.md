# Lesson 06: Binary angles (BAM) & trig tables

**Goal:** Angles as 32-bit unsigned ints, with table-driven sine, cosine, tangent and `R_PointToAngle`.
**Branch:** lesson/06-binary-angles-trig-tables · **Date:** 2026-12-17

## Observable outcome

`npm test -- src/core/math/angle.table.test.ts` prints a table with one point in each of the 8 octants (the point, the BAM angle in hex, and the angle in degrees), the four axis directions, and `finesine` at the four cardinal angles. The test asserts every value against the canonical result.

## In plain English

The engine needs to know which way things face ("the player is looking north-east") and to turn a direction into "how far across and how far up" (sine and cosine). Instead of degrees, we measure angles like the hand of a clock that has 4,294,967,296 ticks around its face. When the hand goes past the top it simply starts again from zero, so "turn 10 ticks left from 0" lands just below the top on its own, with no special case. Working out sines with a calculator on every frame was far too slow in 1993, so the engine looks them up in a printed table, like a book of log tables. Every computer uses the same printed table, so every computer gets exactly the same answer. We also build the reverse lookup, "which way is that point from me?", which the renderer and the monsters both ask constantly.

## Key concepts

- **BAM (binary angle measurement):** an angle stored as an unsigned 32-bit integer, where the full circle is 2^32. `ANG90 = 0x40000000`, `ANG180 = 0x80000000`. Adding past a full turn wraps to 0 for free (`>>> 0` in JS).
- **Fine angles:** the trig tables have only 8192 entries per circle (`FINEANGLES`). `angle >>> ANGLETOFINESHIFT` (19) keeps the top 13 bits as a table index.
- **`finesine`:** 10,240 entries, a circle and a quarter. **`finecosine`** isn't a separate table: it's the same array read starting a quarter turn (2048 entries) later, because cos(θ) = sin(θ + 90°).
- **`finetangent`:** 4096 entries covering −90°..+90°, the only half of the circle tangent is needed for (the field of view).
- **`tantoangle` + `SlopeDiv`:** the reverse lookup (arctangent). A slope from 0 to 1, scaled to 0..2048, gives an angle from 0° to 45°.
- **The octant trick:** `R_PointToAngle` folds any direction into the first 45° by swapping and negating x and y, looks it up there, then unfolds the answer. So one small table covers the whole circle.

## The problem

Without an FPU, `sin()` on a 386 was a long software routine, and the renderer needs a sine or cosine for every wall and every screen column, every frame. A lookup table costs one memory read. It also makes the answers bit-identical on every machine, because nobody's maths library is involved at runtime.

Degrees and radians are bad fits for integers: 360 doesn't divide evenly by powers of two, and you'd need `if (a >= 360) a -= 360` after every addition. Mapping the full circle onto the full range of a 32-bit integer makes wraparound automatic (the CPU's own overflow does it), and the top bits of the angle *are* the table index, so a single shift converts between them.

Memory was tight (4 MB), so the tables are sized to the minimum: 8192 steps per circle is about 0.044°, finer than one screen column at 320 pixels across a 90° field of view.

## The idea

A BAM angle and how its top bits become a table index:

```
 bit 31        19 18                       0
 ┌──────────────┬──────────────────────────┐
 │ fine index   │ discarded by >>> 19      │    ANG90 = 0x4000_0000 → index 2048
 │ (13 bits)    │ (19 bits of sub-step)    │    ANG180 = 0x8000_0000 → index 4096
 └──────────────┴──────────────────────────┘
```

The circle, in BAM (counter-clockwise from east, as on the automap):

```
                ANG90 0x40000000
                       │
         oct 2         │        oct 1
               ╲       │       ╱
        oct 3    ╲     │     ╱    oct 0
 ANG180 ───────────────┼───────────────  0 (east)
 0x80000000      ╱     │     ╲    oct 7
        oct 4  ╱       │       ╲
         oct 5         │        oct 6
                       │
               ANG270 0xC0000000
```

`finesine` and its `finecosine` view share one buffer:

```
 index   0        2048       4096       6144       8192      10240
         ├──────────┼──────────┼──────────┼──────────┼──────────┤
 finesine│ 0°..90°  │ 90°..180°│180°..270°│270°..360°│ 0°..90° again
         └──────────┴──────────┴──────────┴──────────┴──────────┘
                    ├─────────── finecosine[0..8191] ────────────┤
```

From an angle to a sine:

```mermaid
flowchart LR
  ang["angle (BAM uint32)"] --> shift["angle >>> 19<br/>(ANGLETOFINESHIFT)"]
  shift --> idx["fine index 0..8191"]
  idx --> sin["finesine[idx]<br/>(fixed 16.16)"]
  idx --> cos["finecosine[idx]<br/>= finesine[idx + 2048]"]
```

`R_PointToAngle`: fold into 0°..45°, look up, unfold:

```mermaid
flowchart TD
  start["pointToAngle(x, y)"] --> zero{"x = 0 and y = 0?"}
  zero -- yes --> ret0["return 0"]
  zero -- no --> fold["make x, y positive<br/>(remember the signs)"]
  fold --> big{"|x| > |y|?"}
  big -- yes --> s1["t = tantoangle[SlopeDiv(|y|, |x|)]<br/>(angle from the x axis)"]
  big -- no --> s2["t = tantoangle[SlopeDiv(|x|, |y|)]<br/>(angle from the y axis)"]
  s1 --> unfold["pick the octant from the signs<br/>and add / subtract t from<br/>0, ANG90, ANG180 or ANG270"]
  s2 --> unfold
  unfold --> out["BAM angle (>>> 0)"]
```

## Plan

- [x] 1. `angle.ts`: BAM constants (`ANG45`…`ANG270`), wraparound (`angleAdd`), fine-angle constants and `toFineIndex`, and a debug `angleToDegrees`
- [x] 2. `tables.ts`: the canonical `finesine`, `finecosine` (a view), `finetangent` and `tantoangle`, ported with attribution; tests for known values and the cosine view
- [x] 3. Architecture test: ban `Math.sin`/`cos`/`tan`/`atan` and friends in `src/core`
- [x] 4. `SlopeDiv` and `pointToAngle` / `pointToAngle2` in all 8 octants (plus the axes)
- [x] 5. `tools/trig-tables.ts`: a generator that rebuilds the tables, and a test that diffs it against the canonical data
- [x] 6. Observable outcome: the printed octant and cardinal-sine table

## What we built

**`src/core/math/angle.ts`** (tested by `angle.test.ts`): the engine's unit for "which way". Constants, plus two helpers.

- `ANG45 = 0x20000000` … `ANG270 = 0xc0000000`. In JS an angle is a number in 0..2^32 − 1, so `ANG180` is the positive number 2147483648, not a negative int32.
- `angleAdd(a, b)` is `(a + b) >>> 0`: unsigned wraparound, the `angle_t` overflow C gets for free. Turning right is adding a negative angle.
- `toFineIndex(angle)` is `angle >>> ANGLETOFINESHIFT`. It keeps the top 13 bits, so 2^32 BAM steps become 8192 table rows. **It must be `>>>`:** angles are unsigned, and `>>` would make every angle from `ANG180` up a negative index (`finesine[-2048]` is `undefined`, and that becomes `NaN` silently).
- `FINEANGLES = 8192`, `FINEMASK = 8191`, and the debug-only `angleToDegrees`.

**`src/core/math/tables.data.ts`**: id's numbers, nothing else. Generated mechanically from linuxdoom-1.10 `tables.c` (same values, same order, 8 per line) with an attribution header, never edited by hand. It's kept apart so the readable API isn't buried under 16,385 numbers.

**`src/core/math/tables.ts`** (tested by `tables.test.ts`): the typed tables the engine reads.

```ts
export const finesine: Int32Array = Int32Array.from(FINESINE_DATA);
export const finecosine: Int32Array = finesine.subarray(FINEANGLES / 4, FINEANGLES / 4 + FINEANGLES);
export const finetangent: Int32Array = Int32Array.from(FINETANGENT_DATA);
export const tantoangle: Uint32Array = Uint32Array.from(TANTOANGLE_DATA);
```

- `finecosine` is a **view**, not a copy: same `ArrayBuffer`, starting 2048 entries (a quarter turn) in, because cos θ = sin(θ + 90°). It's our `finecosine = &finesine[FINEANGLES/4]`. The 10,240-entry `finesine` (a circle and a quarter) is what keeps the last cosines in bounds.
- Signed fixed-point tables are `Int32Array`. `tantoangle` holds unsigned `angle_t`s, so it's a `Uint32Array`.

**`src/core/architecture.test.ts`**: the scan now bans `Math.sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`, the hyperbolics and `Math.PI` in core. The check moved into an exported `bannedGlobals(source)` with its own snippet tests (rejects `Math.sin(a)`, allows `Math.imul`, `finesine[…]`), so a green scan is known to mean something. We also planted a `Math.sin` in `angle.ts` to watch the scan fail, then removed it.

**`src/core/math/pointToAngle.ts`** (tested by `pointToAngle.test.ts`): "which way is that point?"

- `SlopeDiv(num, den)` turns a slope from 0 to 1 into a `tantoangle` row from 0 to 2048, as `((num << 3) >>> 0) / (den >>> 8)`, floored and clamped. That's num/den × 2048 using one integer divide. If `den < 512` it gives up and returns 2048 (45°).
- `pointToAngle(x, y)` folds the vector into 0°..45° (absolute values, smaller over larger), looks up `t = tantoangle[SlopeDiv(…)]`, and unfolds it by the signs: `t`, `ANG90 − 1 − t`, `ANG90 + t`, `ANG180 − 1 − t`, `ANG180 + t`, `ANG270 − 1 − t`, `ANG270 + t`, `−t`. Each result ends with `>>> 0`.
- `pointToAngle2(x1, y1, x2, y2)` subtracts (wrapping like a C int) and calls `pointToAngle`. Unlike the original, there's no hidden `viewx`/`viewy` global: the function is pure.

**`tools/trig-tables.ts`** (tested by `tools/trig-tables.test.ts`): id's disabled `R_InitTables` / `R_InitPointToAngle` recipe, runnable. `generateTables('float')` emulates C exactly:

```ts
const float = precision === 'float' ? Math.fround : (x: number) => x;   // "store into a float variable"
const PI = precision === 'float' ? 3.141592657 : Math.PI;                 // the DOS header's PI
// tantoangle: unsigned × float is a float multiply, so 0xffffffff becomes 2^32
return Math.trunc(float(float(0xffffffff) * f));
```

That rebuilds all three tables with **0 mismatches**. `generateTables('double')` is the obvious JS version and gets 33 / 204 / 1,883 entries wrong. `diffTable` and `trigTablesReport` print the comparison.

**`src/core/math/angle.table.test.ts`**: the observable outcome (below). **`src/core/math/index.ts`** re-exports the new modules.

## Gotchas & vanilla quirks

- **`>>>` for angles, `>>` for fixed point.** Lesson 05 needed the sign-keeping `>>`. Angles are unsigned, so `toFineIndex` needs `>>>`. Mixing them up gives negative indexes, which in JS means `undefined` → `NaN`, with no error.
- **Angles stored as int32 are still fine.** The sim (and C code) often keeps angles in signed ints, so `ANG270 | 0` is negative. `angleAdd` and `toFineIndex` both normalise with `>>>`, so the bit pattern is what counts.
- **The tables never reach exactly 1.0.** Each entry is the value at the *middle* of its step ((i + 0.5)/8192 of a turn), so the maximum sine is 65535, sin 0 is 25 and "tan 45°" is 65586.
- **The last quarter of `finesine` is not a copy of the first.** In 12 places it differs by one (float rounding), and the table isn't perfectly symmetric either (17 entries break `sin(θ + 180°) = −sin θ`). You can't replace the extra 2048 entries with `& FINEMASK`, and you can't derive cosine by symmetry: read the real table.
- **`// VANILLA QUIRK:` north, west and the diagonal are one step short.** The octants measured back from an axis use `ANG90 − 1 − t`, so due north is `0x3fffffff`, west is `0x7fffffff` and (1, 1) is `ANG45 − 1`. East (0) and south (`ANG270`) are exact. The degrees column prints 90.0000° for north because the difference is 1/2^32 of a turn.
- **`// VANILLA QUIRK:` `SlopeDiv`'s `num << 3` wraps** once `num` reaches 2^29 (8192 map units), so angles to very distant points come out wrong. Later source ports changed `R_PointToAngle` for this. Demos were recorded with it, so we keep it.
- **`SlopeDiv` truncates the slope**, so `pointToAngle` is up to one `tantoangle` row low: (3, 1) is 18.4182°, against the true 18.4349°.
- **`// VANILLA QUIRK:` `pointToAngle2`'s subtraction wraps** for points more than 32767 map units apart, like a C `int`.
- **The original's octant comments skip 6** (0, 1, 2, 3, 4, 5, 7, 8). Ours are numbered 0–7 counter-clockwise from east.
- **Regenerating the tables needs C's `float` behaviour, not JS doubles**, and the slightly wrong `PI = 3.141592657`. Even then it relies on `Math.sin`/`tan`/`atan` returning particular bits, which the spec doesn't promise. That's why the engine ships id's data and the generator lives in `tools/`.
- **Pin canonical values, not true maths.** I first wrote the outcome test's expected octant angles from the exact atan(1/3). They were wrong: the canonical answer is `tantoangle[682]`. The source of truth is the original's arithmetic, worked through by hand.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/math/angle.ts#ANG45`…`ANG270` | `ANG45`, `ANG90`, `ANG180`, `ANG270` (tables.h) |
| `src/core/math/angle.ts#FINEANGLES`, `FINEMASK`, `ANGLETOFINESHIFT` | same names (tables.h) |
| `src/core/math/angle.ts#angleAdd` | `angle_t` addition (unsigned overflow) |
| `src/core/math/angle.ts#toFineIndex` | the `angle >> ANGLETOFINESHIFT` idiom |
| `src/core/math/tables.ts#finesine`, `finecosine` | `finesine` (tables.c), `finecosine = &finesine[FINEANGLES/4]` (r_main.c) |
| `src/core/math/tables.ts#finetangent`, `tantoangle`, `SLOPERANGE` | same names (tables.c, tables.h) |
| `src/core/math/pointToAngle.ts#SlopeDiv` | `SlopeDiv` (tables.c) |
| `src/core/math/pointToAngle.ts#pointToAngle` | `R_PointToAngle` (r_main.c), with the view origin passed in |
| `src/core/math/pointToAngle.ts#pointToAngle2` | `R_PointToAngle2` (r_main.c) |
| `tools/trig-tables.ts#generateTables` | `R_InitTables`, `R_InitPointToAngle` (r_main.c, disabled with `#if 0`) |
| `angleToDegrees`, `diffTable`, `trigTablesReport` | none (debug and tool helpers) |

## Try it

The observable outcome:

```
$ npm test -- src/core/math/angle.table.test.ts
Lesson 06: binary angles and trig tables
where      point     BAM        degrees
octant 0   (3, 1)    0x0d18ec80   18.4182°
octant 1   (1, 3)    0x32e7137f   71.5818°
octant 2   (-1, 3)   0x4d18ec80  108.4182°
octant 3   (-3, 1)   0x72e7137f  161.5818°
octant 4   (-3, -1)  0x8d18ec80  198.4182°
octant 5   (-1, -3)  0xb2e7137f  251.5818°
octant 6   (1, -3)   0xcd18ec80  288.4182°
octant 7   (3, -1)   0xf2e71380  341.5818°
east       (1, 0)    0x00000000    0.0000°
north      (0, 1)    0x3fffffff   90.0000°
west       (-1, 0)   0x7fffffff  180.0000°
south      (0, -1)   0xc0000000  270.0000°

0°    0x00000000  fine    0  sin     25  0.00038  cos  65535  0.99998
90°   0x40000000  fine 2048  sin  65535  0.99998  cos    -25 -0.00038
180°  0x80000000  fine 4096  sin    -25 -0.00038  cos -65535 -0.99998
270°  0xc0000000  fine 6144  sin -65535 -0.99998  cos     25  0.00038
```

Read it:
- **Octants 0, 2, 4, 6** add `t = tantoangle[682] = 0x0d18ec80` to 0, 90°, 180° or 270°. **Octants 1, 3, 5, 7** measure back from the next axis, so their hex is the complement (`0x40000000 − 1 − t = 0x32e7137f`; octant 7 is plain `−t`, so it ends in `…80`, not `…7f`).
- **North and west** are `…ffff`, one BAM step short of `ANG90` and `ANG180`, while east and south are exact (the `− 1` quirk).
- **sin 0 is 25, not 0, and sin 90° is 65535, not 65536**: each row holds the value at the middle of its step. The cosine column is the same numbers read 2048 rows later.

How the tables were made:

```
$ npx tsx tools/trig-tables.ts
table        precision  mismatches  max delta  first bad index
finesine     float               0          0                -
finesine     double             33          1              455
finetangent  float               0          0                -
finetangent  double            204      18994                0
tantoangle   float               0          0                -
tantoangle   double           1883         16               20
```

In a REPL: `npx tsx -e "import {pointToAngle2, toFixed, angleToDegrees} from './src/core/math/index.ts'; console.log(angleToDegrees(pointToAngle2(0, 0, toFixed(100), toFixed(100))))"` prints `44.99999991618097`: the diagonal is `ANG45 - 1`, one BAM step (360/2^32 degrees) short of 45°.

## Quiz (optional)

1. **Why does mapping the full circle onto 2^32 make angle arithmetic simpler than degrees, both in 1993 C and in our JS?**
   <details><summary>Answer</summary>Degrees need a wrap check after every addition (`if (a >= 360) a -= 360`, and the same for negatives), and 360 isn't a power of two, so you can't turn an angle into a table index with a shift. With BAM the full circle is exactly the range of a 32-bit unsigned integer: the CPU's own overflow does the wrapping (in JS, `>>> 0`), turning the other way is just adding a negative number, and the top 13 bits <em>are</em> the table index (`angle >>> 19`).</details>

2. **`toFineIndex` uses `>>>`, but Lesson 05's `FixedMul` needed `>>`. What exactly goes wrong if `toFineIndex` uses `>>`, and why might the bug survive for a while?**
   <details><summary>Answer</summary>Angles are unsigned. For any angle from `ANG180` up (or any angle stored as a negative int32), `>>` keeps the sign bit and gives a negative index: `ANG270 >> 19` is −2048. `finesine[-2048]` is `undefined` in JS, which turns into `NaN` in any maths, with no exception. Angles in the first half of the circle still work, so the bug only shows when something faces south or west.</details>

3. **`finecosine` is a view into `finesine` starting 2048 entries in. Why does that work, why does `finesine` need 10,240 entries rather than 8,192, and why can't we save memory by using `finesine[(i + 2048) & FINEMASK]` instead?**
   <details><summary>Answer</summary>cos θ = sin(θ + 90°), and 90° is 2048 fine steps, so reading the sine table a quarter turn later gives cosines: no second table. A cosine index runs to 8191, which means sine rows up to 10239, so the table stores an extra quarter circle. The extra quarter isn't an exact copy of the first quarter: in 12 places float rounding made them differ by one. Masking would change those cosines by one unit, and the original reads the real extra rows, so a faithful engine (and demo sync) has to as well.</details>

4. **`pointToAngle` only has a table for 0°..45°. How does it handle a point like (−1, −3), and why did id fold everything into one eighth of the circle?**
   <details><summary>Answer</summary>It makes x and y positive (1, 3), sees |x| ≤ |y|, and computes `t = tantoangle[SlopeDiv(1, 3)]`, the angle measured from the y axis. From the signs (both negative, y the larger) it knows the point is in the 225°..270° octant and returns `ANG270 − 1 − t`. Dividing the smaller value by the larger keeps the slope between 0 and 1, so a 2049-entry table indexed 0..2048 covers every case, never divides by a larger number than it must, and never needs an infinite tangent. The symmetry of the circle does the rest.</details>

5. **The generator rebuilds the tables exactly when it emulates C's `float`. So why do we ship id's 16,000 numbers instead of generating them at startup?**
   <details><summary>Answer</summary>Generating them would need `Math.sin`, `Math.tan` and `Math.atan` at runtime, and the spec lets those vary in their last bits between JS engines and platforms. One bit of difference in a table entry can change a wall column or an aiming angle and desync a demo. Shipping the canonical data makes the tables the same everywhere by construction. (It also matches the original, which disabled its generator for the same reason.) The generator stays in `tools/` as documentation and as a check that we understand where the numbers came from.</details>

## Further reading

- linuxdoom-1.10 `tables.h` / `tables.c` (the tables and `SlopeDiv`), and `r_main.c` (`R_PointToAngle`, plus the disabled `R_InitTables` generator).
- Doom Wiki: "Angle" and "Binary angular measurement".
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the trigonometry and angles section.
- Chocolate Doom `tables.c` / `r_main.c`: the same tables and `R_PointToAngle`, kept vanilla-exact.
- MDN: `Math.fround` (emulating C `float`), `TypedArray.prototype.subarray` (views that share a buffer), and the "implementation-approximated" note on `Math.sin`.
