# Lesson 05: 16.16 fixed-point numbers

**Goal:** Correct `FixedMul`/`FixedDiv` that exactly match the original's integer results, with no precision loss in JS.
**Branch:** lesson/05-fixed-point · **Date:** 2026-12-17

## Observable outcome

`npm test -- src/core/math/fixed.table.test.ts` prints a table of `FixedMul` and `FixedDiv` results (inputs in hex and decimal, our result, and the naive floating-point answer). It includes a pair where the naive `a * b` gives the wrong answer and ours doesn't. A second test checks `FixedMul` and `FixedDiv` against a `BigInt` reference for 100,000 seeded random pairs.

## In plain English

Our engine needs to handle fractions, like "the player is 12.75 units along this wall". But every computer must produce *exactly* the same answer, down to the last bit, every time. So we don't use decimals at all. We store every number as a whole number of 1/65536ths, like keeping money as a count of pennies instead of £12.75. Adding pennies is easy. Multiplying and dividing them needs care: £2 × £3 counted in pennies is 200 × 300 = 60,000, which is 100 times too big, so we have to scale back down. In JavaScript the in-between result can also get too big to store exactly, so we multiply in halves, the way you do long multiplication on paper. Division gets a safety check, so "divide by almost nothing" gives "very big" instead of garbage or a crash. Get any of this wrong and the simulation drifts, demos desync and walls wobble.

## Key concepts

- **Fixed point:** a fractional number stored as an integer with an *implied* binary point. In 16.16 the top 16 bits are the whole part and the bottom 16 bits are the fraction, so the integer `n` means `n / 65536`.
- **`FRACBITS = 16`, `FRACUNIT = 65536`:** "one" in fixed point is `1 << 16`. Converting a map integer to fixed is `x << FRACBITS`.
- **Add and subtract are free:** `a + b` of two fixed values is already fixed. Only multiply and divide need rescaling.
- **`FixedMul(a, b)`:** `(a × b) >> 16` with the product computed at **64-bit** width, then truncated back to 32 bits.
- **The JS problem:** JS numbers are doubles with 53 bits of exact integer precision. A 32×32-bit product needs up to 63 bits, so `a * b` can round. We rebuild the needed bits from 16-bit halves with `Math.imul`.
- **int32 wraparound with `| 0`:** C's `int` silently wraps at ±2^31. `| 0` reproduces that in JS (it is ToInt32: take the value mod 2^32).
- **`>>` vs `>>>`:** `>>` is an *arithmetic* shift that keeps the sign (−8 >> 1 = −4). `>>>` is a *logical* shift that treats the value as unsigned. Fixed-point maths wants `>>`.
- **`FixedDiv(a, b)`:** `(a << 16) / b`, with an **overflow guard** `(abs(a) >> 14) >= abs(b)` that returns `MAXINT`/`MININT` instead of overflowing or dividing by zero.

## The problem

A 386 or 486SX had **no floating-point unit (FPU)**. Float maths was emulated in software and took hundreds of cycles per operation. Integer add, shift and multiply were fast. Even on a 486DX with an FPU, moving values between integer and float registers was slow. So the whole engine (positions, speeds, the renderer's scales and slopes) uses integers with an agreed-on binary point. That choice also makes every machine produce bit-identical results, which is exactly what demo playback (and our future MCP agents) need.

The x86 made `FixedMul` cheap: `IMUL` multiplies two 32-bit registers into a 64-bit result split across `EDX:EAX`, and `SHRD` shifts the middle 32 bits out. JS has no 64-bit integer multiply on plain numbers. `a * b` is a double multiply that keeps only 53 bits, and `BigInt` is exact but allocates and is far too slow for the renderer's inner loops. So we split each operand into 16-bit halves, so that every partial product fits in 32 bits exactly. That is long multiplication, done in base 65536.

## The idea

How the 32 bits of a fixed value are read:

```
 bit 31                16 15                 0
 ┌──────────────────────┬────────────────────┐
 │ whole part (signed)  │ fraction (/65536)  │      0x0001_8000 = 1.5
 └──────────────────────┴────────────────────┘      0xFFFF_8000 = -0.5
```

`FixedMul` wants bits 16..47 of the 64-bit product:

```
 64-bit product of a × b
 63            48 47                          16 15             0
 ┌───────────────┬──────────────────────────────┬───────────────┐
 │  discarded    │      the result we keep      │  discarded    │
 └───────────────┴──────────────────────────────┴───────────────┘
```

Splitting into halves: `a = ah·2^16 + al` and `b = bh·2^16 + bl`, so

```
 a·b      = ah·bh·2^32 + (ah·bl + al·bh)·2^16 + al·bl
 a·b >> 16 = ah·bh·2^16 + ah·bl + al·bh + (al·bl >>> 16)      (then mod 2^32)
```

```mermaid
flowchart LR
  a["a (int32)"] --> ah["ah = a >> 16<br/>(signed high half)"]
  a --> al["al = a & 0xFFFF<br/>(unsigned low half)"]
  b["b (int32)"] --> bh["bh = b >> 16"]
  b --> bl["bl = b & 0xFFFF"]
  ah & bh --> hh["Math.imul(ah, bh) << 16"]
  ah & bl --> hl["Math.imul(ah, bl)"]
  al & bh --> lh["Math.imul(al, bh)"]
  al & bl --> ll["(al * bl) >>> 16"]
  hh & hl & lh & ll --> sum["sum | 0<br/>(wrap to int32)"]
```

`FixedDiv` decides before dividing:

```mermaid
flowchart TD
  start["FixedDiv(a, b)"] --> guard{"(abs(a) >> 14) >= abs(b)?<br/>result would not fit"}
  guard -- yes --> sign{"(a ^ b) < 0?<br/>signs differ"}
  sign -- yes --> minint["return MININT"]
  sign -- no --> maxint["return MAXINT"]
  guard -- no --> div["FixedDiv2: trunc(a · 65536 / b) | 0"]
```

## Plan

- [x] 1. Constants and conversions: `FRACBITS`, `FRACUNIT`, `MAXINT`, `MININT`, `toFixed`, `fromFixed`, `fixedToString`
- [x] 2. `FixedMul` against a table of known results (fractions, negatives, wraparound, `MININT`/`MAXINT`)
- [x] 3. `FixedMul` property test: 100k seeded random pairs against a `BigInt` reference
- [x] 4. `FixedDiv`: the overflow guard, the division, known values and a `BigInt` property test
- [x] 5. Observable outcome: the printed table, including the pair where the naive product is wrong

## What we built

**`src/core/math/fixed.ts`**: the number system every later lesson uses. Tested by three files: `fixed.test.ts` (known values), `fixed.reference.test.ts` (BigInt reference, 100k pairs) and `fixed.table.test.ts` (the printed outcome).

- **Constants.** `FRACBITS = 16`, `FRACUNIT = 1 << 16`, and `MAXINT`/`MININT` (the int32 limits, which `FixedDiv` uses as "plus/minus infinity").
- **`toFixed(n)`** is `n << FRACBITS`, the original's idiom for turning map integers into positions. JS `<<` already returns an int32, so `toFixed(32768)` wraps to `MININT` like a C `int`. This is why map coordinates are 16-bit.
- **`fromFixed` / `fixedToString`** turn a fixed value into a float or a `"1.50000"` string, **for debugging and tests only**. A float must never flow back into sim state.
- **`FixedMul(a, b)`**: long multiplication in base 2^16.

  ```ts
  const ah = a >> 16;        // signed high half (floors: -1.5 → -2)
  const al = a & 0xffff;     // unsigned low half (-1.5 → +0.5)
  const low = (al * bl) >>> 16;
  return ((Math.imul(ah, bh) << 16) + Math.imul(ah, bl) + Math.imul(al, bh) + low) | 0;
  ```
  Each partial product fits in 32 bits, and we only need the answer mod 2^32. So `Math.imul` (int32 multiply, low 32 bits) is exact for every term, and the final `| 0` is C's silent wraparound. No `BigInt`, no allocation, and it's about as fast as a plain multiply.
- **`FixedDiv(a, b)`**: a cheap shift-and-compare guard, then the division.

  ```ts
  if (abs32(a) >> 14 >= abs32(b)) return (a ^ b) < 0 ? MININT : MAXINT;
  return Math.trunc((a * FRACUNIT) / b) | 0;   // FixedDiv2
  ```
  The guard asks "is |a / b| ≥ 16384?" without dividing. `(a ^ b) < 0` asks "do the signs differ?". Division by zero always takes the guard (except `MININT / 0`; see the quirks), so the renderer gets "very big" instead of a crash. The division itself is done in doubles, as linuxdoom's `FixedDiv2` does, and here that is provably exact: `a · 2^16` is at most 2^47, and one double divide can't round across an integer at these sizes.
- **`abs32(x)`** is `Math.abs(x) | 0`, which reproduces C's `abs(MININT) === MININT` overflow.

**`src/core/math/fixed.reference.test.ts`**: the "Done when". `referenceMul` and `referenceDiv` are the C code written out literally in `BigInt` (`BigInt.asIntN(32, …)` is `| 0`). They're compared on every pair of 11 edge values, and on 100,000 pairs from a seeded xorshift32. The pairs use `next() >> (next() & 31)`, so small values and fractions are tested as well as huge ones. We checked the test isn't vacuous by mutating the code: the naive float multiply fails both `FixedMul` checks, and `Math.floor` in place of `Math.trunc` fails both `FixedDiv` checks.

**`src/core/math/fixed.table.test.ts`**: the observable outcome. Prints our results next to the naive float versions a web developer would write first, and asserts the whole table.

**`src/core/math/index.ts`** re-exports the module.

## Gotchas & vanilla quirks

- **The naive `a * b` is only wrong when the result overflows.** If the true answer fits in int32, `|a · b| < 2^47` and the double is exact. The rounding only bites when the answer wraps, but vanilla *does* wrap in places (huge intermediate values in the renderer and in intercept maths), and demo sync needs those wrapped bits to be exact. Example: `0x40000001 × 0x3fffffff` is 2^60 − 1. As a double that rounds to 2^60, so the naive version returns 0 where the original returns −1.
- **`FixedMul` floors, `FixedDiv` truncates.** `>>` on a negative number rounds toward minus infinity (`FixedMul(-1, 1) = -1`), while C's `/` rounds toward zero (`FixedDiv(-1.0, 3.0) = -0x5555`). Mixing these up is an off-by-one that only shows on negative values.
- **`>>` vs `>>>`.** The high half must use `>>` to keep the sign. `>>>` is only for the low-half product, which is genuinely unsigned (`al · bl` can exceed 2^31).
- **`// VANILLA QUIRK:` the guard is conservative.** It saturates any quotient ≥ 16384, although up to 32767 would fit. `FixedDiv(16384.0, 1.0)` is `MAXINT`. We keep it: wall scales in the renderer pass through this guard.
- **`// VANILLA QUIRK:` `abs(MININT)` is `MININT`.** With `b = MININT` the guard always fires, so `FixedDiv(1.0, MININT)` is `MININT` rather than a tiny negative number. With `a = MININT` the guard can never fire, so the division wraps: `FixedDiv(MININT, 1) = 0`, as in Chocolate Doom. linuxdoom calls `I_Error("FixedDiv: divide by zero")` there, and the DOS original's `IDIV` would fault. `MININT / 0` crashes the original. We return 0. The game never produces either value.
- **`0 / 0` is `MAXINT`**, because `0 >= 0` passes the guard.
- **`toFixed` is for integers.** `toFixed(1.5)` is *not* `0x18000`, because `<<` truncates its input to an int first. Fractional constants are written as fixed literals (`0x18000`, `FRACUNIT / 2`), as the original does.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/math/fixed.ts#FRACBITS`, `FRACUNIT` | `FRACBITS`, `FRACUNIT` (m_fixed.h) |
| `src/core/math/fixed.ts#FixedMul` | `FixedMul` (m_fixed.c) |
| `src/core/math/fixed.ts#FixedDiv` | `FixedDiv` (m_fixed.c) |
| `FixedDiv2` (module-private in fixed.ts) | `FixedDiv2` (m_fixed.c; uses `double` in linuxdoom) |
| `MAXINT`, `MININT` | `MAXINT`, `MININT` (doomtype.h / limits.h) |
| `toFixed(n)` | the `x << FRACBITS` idiom (e.g. `P_LoadVertexes`, `P_SpawnMapThing`) |
| `fixedToString`, `fromFixed` | none (debug helpers) |

## Try it

```
$ npm test -- src/core/math/fixed.table.test.ts
Lesson 05: fixed point vs naive float
op   a                        b                        ours                     naive float
mul  0x00018000      1.50000  0x00020000      2.00000  0x00030000      3.00000  0x00030000      3.00000
mul  0xfffe8000     -1.50000  0x00008000      0.50000  0xffff4000     -0.75000  0xffff4000     -0.75000
mul  0x00640000    100.00000  0x01900000    400.00000  0x9c400000 -25536.00000  0x9c400000 -25536.00000
mul  0x40000001  16384.00002  0x3fffffff  16383.99998  0xffffffff     -0.00002  0x00000000      0.00000  <- differs
mul  0x7fffffff  32767.99998  0x7fffffff  32767.99998  0xffff0000     -1.00000  0xffff0000     -1.00000
div  0x00030000      3.00000  0x00020000      2.00000  0x00018000      1.50000  0x00018000      1.50000
div  0xffff0000     -1.00000  0x00030000      3.00000  0xffffaaab     -0.33333  0xffffaaab     -0.33333
div  0x00010000      1.00000  0x00000000      0.00000  0x7fffffff  32767.99998  0x00000000      0.00000  <- differs
div  0x4e200000  20000.00000  0x00008000      0.50000  0x7fffffff  32767.99998  0x9c400000 -25536.00000  <- differs
```

Read the rows:
- **Row 3:** 100 × 400 = 40000 doesn't fit in 16 whole bits, so *both* versions wrap to −25536. That's the original's behaviour, not a bug in ours.
- **Row 4:** the precision case. The naive double rounds 2^60 − 1 up to 2^60 and loses the bit that decides the answer.
- **Rows 8–9:** the naive division has no guard. 1/0 becomes `Infinity | 0 = 0`, and an overflow wraps negative. Ours saturates to `MAXINT`.

And the "Done when":

```
$ npm test -- src/core/math/fixed.reference.test.ts
 PASS  src/core/math/fixed.reference.test.ts
  FixedMul vs BigInt reference
    ✓ matches on every pair of edge values
    ✓ matches on 100000 seeded random pairs
  FixedDiv vs BigInt reference
    ✓ matches on every pair of edge values
    ✓ matches on 100000 seeded random pairs
```

Play with it in a REPL: `npx tsx -e "import {FixedMul} from './src/core/math/fixed.ts'; console.log(FixedMul(0x18000, 0x18000).toString(16))"` prints `24000` (1.5² = 2.25).

## Quiz (optional)

1. **Why did id use 16.16 fixed point instead of `float`, and what does the choice still buy us today, when every CPU has a fast FPU?**
   <details><summary>Answer</summary>In 1993 a 386 or 486SX had no FPU, so float maths was emulated at hundreds of cycles per operation, while integer add, shift and `IMUL` were fast. Today the payoff is <b>determinism</b>: integer results are bit-identical on every machine, compiler and JS engine. That's what makes demo playback (a recorded input list replayed into the sim) stay in sync, and what will make agent runs reproducible in the MCP phase.</details>

2. **`FixedMul` computes `(a × b) >> 16`. Why can't we write `Math.floor(a * b / 65536) | 0` in JS, and when does that version actually go wrong?**
   <details><summary>Answer</summary>JS numbers are doubles with 53 bits of exact integer precision, but a 32×32-bit product needs up to 63 bits, so `a * b` rounds away low bits. It only matters when the product exceeds 2^53, which in practice means when the true result overflows int32 and wraps. The wrapped bits are still well defined in C (bits 16..47 of the exact product), and vanilla relies on them, so the rounded double gives a different, wrong answer (e.g. 0 instead of −1 for `0x40000001 × 0x3fffffff`).</details>

3. **In the split, the high half is `a >> 16` but the low half is `a & 0xffff`. What would go wrong if the high half used `>>> 16`?**
   <details><summary>Answer</summary>`>>>` is a logical (unsigned) shift. For a negative `a` it would produce a large positive high half (e.g. 0xFFFE instead of −2 for −1.5), so `a` would be treated as about +65534.5 and every product with a negative input would be wrong. The split relies on `a = ah · 2^16 + al` with the sign carried entirely by `ah` (signed) and `al` always in 0..65535.</details>

4. **The renderer divides by a wall's distance. What happens when you look exactly along a wall, so the divisor is 0 or tiny, and why is the guard written as `(abs(a) >> 14) >= abs(b)` rather than just doing the division?**
   <details><summary>Answer</summary>The guard catches it: any quotient of 16384 or more (including any division by zero, except the impossible `MININT / 0`) returns `MAXINT` or `MININT` with the right sign, so the renderer gets "enormous" instead of a crash or wrapped garbage. Writing it as a shift and compare avoids the expensive divide entirely in the overflow case, and it never overflows itself. The cost is that it's conservative: quotients from 16384 to 32767 saturate too, a quirk we keep for fidelity.</details>

5. **`FixedMul(-1, 1)` is −1 but `FixedDiv(-FRACUNIT, 3 · FRACUNIT)` is −0x5555, not −0x5556. Why do the two functions round negative results in different directions, and why must we copy that?**
   <details><summary>Answer</summary>`FixedMul` ends with an arithmetic right shift, which floors (toward −∞). `FixedDiv` uses C integer division, which truncates (toward 0). The original has this asymmetry, so a faithful engine must too. A one-unit difference in a position or a momentum compounds tic after tic, and a demo replay would drift out of sync.</details>

## Further reading

- linuxdoom-1.10 `m_fixed.c` / `m_fixed.h`: `FixedMul`, `FixedDiv`, `FixedDiv2` (only ~30 lines).
- Chocolate Doom `m_fixed.c`: the portable 64-bit `int64_t` versions we match.
- Fabien Sanglard, *Game Engine Black Book: DOOM*: the chapter on fixed-point arithmetic and the 386/486 FPU situation.
- Doom Wiki: "Fixed point" (doomwiki.org/wiki/Fixed_point).
- MDN: `Math.imul`, bitwise operators (`>>`, `>>>`, `| 0` / ToInt32), `Number.MAX_SAFE_INTEGER`, `BigInt.asIntN`.
- Knuth, *TAOCP* Vol. 2 §4.3.1: multiple-precision multiplication (the "split into halves" technique in general form).
