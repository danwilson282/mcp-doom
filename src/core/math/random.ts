/**
 * The engine's only source of randomness. Our m_random.c.
 *
 * Nothing here is random: it's a fixed list of 256 bytes, read in order.
 * That's the point. Given the same starting index, every machine produces
 * the same "random" numbers, so a demo (a recording of inputs alone) replays
 * the same game every time.
 *
 * `rndtable` is ported verbatim from linuxdoom-1.10 m_random.c.
 * Copyright (C) 1993-1996 by id Software, Inc. Released by id under the
 * GNU General Public License in 1999 (github.com/id-Software/DOOM).
 */

/** `unsigned char rndtable[256]`: id's hand-made list of 0..255 values. */
export const rndtable: Uint8Array = Uint8Array.of(
    0,   8, 109, 220, 222, 241, 149, 107,  75, 248, 254, 140,  16,  66,  74,  21,
  211,  47,  80, 242, 154,  27, 205, 128, 161,  89,  77,  36,  95, 110,  85,  48,
  212, 140, 211, 249,  22,  79, 200,  50,  28, 188,  52, 140, 202, 120,  68, 145,
   62,  70, 184, 190,  91, 197, 152, 224, 149, 104,  25, 178, 252, 182, 202, 182,
  141, 197,   4,  81, 181, 242, 145,  42,  39, 227, 156, 198, 225, 193, 219,  93,
  122, 175, 249,   0, 175, 143,  70, 239,  46, 246, 163,  53, 163, 109, 168, 135,
    2, 235,  25,  92,  20, 145, 138,  77,  69, 166,  78, 176, 173, 212, 166, 113,
   94, 161,  41,  50, 239,  49, 111, 164,  70,  60,   2,  37, 171,  75, 136, 156,
   11,  56,  42, 146, 138, 229,  73, 146,  77,  61,  98, 196, 135, 106,  63, 197,
  195,  86,  96, 203, 113, 101, 170, 247, 181, 113,  80, 250, 108,   7, 255, 237,
  129, 226,  79, 107, 112, 166, 103, 241,  24, 223, 239, 120, 198,  58,  60,  82,
  128,   3, 184,  66, 143, 224, 145, 224,  81, 206, 163,  45,  63,  90, 168, 114,
   59,  33, 159,  95,  28, 139, 123,  98, 125, 196,  15,  70, 194, 253,  54,  14,
  109, 226,  71,  17, 161,  93, 186,  87, 244, 138,  20,  52, 123, 251,  26,  36,
   17,  46,  52, 231, 232,  76,  31, 221,  84,  37, 216, 165, 212, 106, 197, 242,
   98,  43,  39, 175, 254, 145, 190,  84, 118, 222, 187, 136, 120, 163, 236, 249
);

/**
 * The engine's two "random" streams. Each is just a cursor into rndtable.
 *
 * One instance belongs to a game session (the original used two globals);
 * passing it around keeps core free of hidden shared state, so two
 * headless games can run side by side without stealing each other's rolls.
 */
export class Random {
  /** P_Random's cursor: the sim's stream. */
  private prndindex = 0;
  /** M_Random's cursor: the cosmetic stream. */
  private rndindex = 0;

  /**
   * A 0..255 roll for anything that changes the game: damage, AI, spawns.
   * Our `P_Random`. Every call must happen identically on every run, or
   * demos desync.
   */
  pRandom(): number {
    // VANILLA QUIRK: advance first, then read, so a fresh stream starts at
    // rndtable[1] (8) and rndtable[0] (0) comes up only every 256th call.
    this.prndindex = (this.prndindex + 1) & 0xff;
    return rndtable[this.prndindex]!;
  }

  /**
   * A 0..255 roll for cosmetics only: menus, the screen wipe. Our `M_Random`.
   * It has its own cursor, so calling it any number of times can't shift
   * the sim's stream.
   */
  mRandom(): number {
    this.rndindex = (this.rndindex + 1) & 0xff;
    return rndtable[this.rndindex]!;
  }

  /** Rewind both streams to the start. Our `M_ClearRandom`. */
  clear(): void {
    this.prndindex = 0;
    this.rndindex = 0;
  }

  /** A snapshot of both cursors. The whole generator is these two numbers. */
  get state(): RandomState {
    return { prndindex: this.prndindex, rndindex: this.rndindex };
  }

  /** Restore a snapshot taken with `state`. */
  set state(snapshot: RandomState) {
    this.prndindex = checkIndex(snapshot.prndindex, 'prndindex');
    this.rndindex = checkIndex(snapshot.rndindex, 'rndindex');
  }
}

/**
 * Where both streams are: each is an index 0..255 into rndtable, pointing at
 * the value returned most recently (0 after a reset). Plain data, so it can
 * be saved, sent over the wire or compared in a test.
 */
export interface RandomState {
  readonly prndindex: number;
  readonly rndindex: number;
}

/** Snapshots may come from outside (a save file, an agent), so check them. */
function checkIndex(index: number, name: string): number {
  if (!Number.isInteger(index) || index < 0 || index > 0xff) {
    throw new RangeError(`${name} must be an integer 0..255, got ${index}`);
  }
  return index;
}
