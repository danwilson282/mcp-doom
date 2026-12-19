import { FRACBITS } from '../math/fixed';
import { BinaryReader } from '../wad/BinaryReader';

// Blockmap grid size (p_local.h).

/** A block is 128 map units on each side. */
export const MAPBLOCKUNITS = 128;
/** A block's side, fixed. */
export const MAPBLOCKSIZE = MAPBLOCKUNITS << FRACBITS;
/** Fixed → block number: drop the 16 fraction bits, then divide by 128 (7 more bits). */
export const MAPBLOCKSHIFT = FRACBITS + 7;

/** Where the grid's bottom-left corner sits in the map, fixed. */
export interface BlockmapOrigin {
  bmaporgx: number;
  bmaporgy: number;
}

/**
 * The block containing the point (x, y), both fixed. The original has no
 * function for this: `(x - bmaporgx) >> MAPBLOCKSHIFT` is written out inline
 * all over p_map.c and p_maputl.c.
 *
 * `>>` is an arithmetic shift, so it rounds towards −∞: a point just left of
 * the origin is block −1, not 0. The result may be off the grid; callers
 * check that (as `linesInBlock` does).
 */
export function blockAt(origin: BlockmapOrigin, x: number, y: number): [bx: number, by: number] {
  return [((x - origin.bmaporgx) | 0) >> MAPBLOCKSHIFT, ((y - origin.bmaporgy) | 0) >> MAPBLOCKSHIFT];
}

/**
 * The blockmap: a grid of 128×128 blocks over the map, each listing the
 * lines that touch it. Answers "which lines are near this point?" with one
 * lookup instead of a scan of every line. Our `bmaporgx`, `bmapwidth`,
 * `blockmap` … globals (p_local.h).
 */
export interface Blockmap extends BlockmapOrigin {
  /** Grid size in blocks. */
  bmapwidth: number;
  bmapheight: number;
  /**
   * Line numbers per block, row by row from the bottom-left:
   * `blocklists[by * bmapwidth + bx]`. Each is a view into one decoded copy
   * of the lump, up to but not including the -1.
   */
  blocklists: Int16Array[];
}

/** The four header words: originx, originy, columns, rows. */
const HEADER_WORDS = 4;

/**
 * BLOCKMAP → the grid. Our `P_LoadBlockMap` (p_setup.c), plus the checks
 * vanilla never made: it trusted every offset and walked each list until it
 * met a -1, wherever in memory that was.
 */
export function loadBlockmap(lump: Uint8Array<ArrayBuffer>, numlines: number): Blockmap {
  // Decode the whole lump to numbers once. An Int16Array laid straight over
  // the bytes would use the CPU's byte order; the reader always reads
  // little-endian (Lesson 02).
  const count = lump.byteLength >> 1;
  if (count < HEADER_WORDS) throw new Error('Map: BLOCKMAP is missing or shorter than its header');
  const r = new BinaryReader(lump.buffer, lump.byteOffset, count * 2);
  const data = Int16Array.from({ length: count }, () => r.i16());

  // The defaults never apply (the lump has at least the header); they just type the four words.
  const [originx = 0, originy = 0, bmapwidth = 0, bmapheight = 0] = data;
  if (bmapwidth < 1 || bmapheight < 1) {
    throw new Error(`Map: BLOCKMAP: grid is ${bmapwidth}×${bmapheight}`);
  }
  const numblocks = bmapwidth * bmapheight;
  if (HEADER_WORDS + numblocks > count) {
    throw new Error(
      `Map: BLOCKMAP: a ${bmapwidth}×${bmapheight} grid needs ${numblocks} offsets but the lump holds ${count - HEADER_WORDS}`,
    );
  }

  const blocklists = Array.from({ length: numblocks }, (_, block) => {
    // Offsets are read unsigned, so lumps up to 128 KB work. Vanilla read them
    // as signed shorts and crashed on blockmaps over 64 KB.
    const start = data[HEADER_WORDS + block]! & 0xffff;
    if (start >= count) {
      throw new Error(
        `Map: BLOCKMAP: block ${block} list starts at word ${start}, past the end of the lump (${count} words)`,
      );
    }
    const end = data.indexOf(-1, start);
    if (end === -1) throw new Error(`Map: BLOCKMAP: block ${block} list (from word ${start}) has no -1 terminator`);
    const list = data.subarray(start, end);
    const bad = list.find((line) => line < 0 || line >= numlines);
    if (bad !== undefined) {
      throw new Error(`Map: BLOCKMAP: block ${block}: line ${bad} does not exist (map has ${numlines} lines)`);
    }
    return list;
  });

  return { bmaporgx: originx << FRACBITS, bmaporgy: originy << FRACBITS, bmapwidth, bmapheight, blocklists };
}

const NO_LINES = new Int16Array(0);

/**
 * The line numbers listed for block (bx, by), in the order the original
 * visits them. Our `P_BlockLinesIterator` (p_maputl.c), minus the callback:
 * callers loop over the result. A block off the grid has no lines (vanilla
 * returns early there too).
 *
 * VANILLA QUIRK: node builders start every list with a 0, meant as a
 * placeholder, but `P_BlockLinesIterator` starts reading *at* it, so line 0
 * is visited first in every block. The per-call `validcount` stamp (Lesson
 * 32) stops it being checked twice, and its bounding box usually rejects it,
 * but the visiting order can change which line the collision code reports,
 * so we keep the 0.
 */
export function linesInBlock(bm: Blockmap, bx: number, by: number): Int16Array {
  if (bx < 0 || by < 0 || bx >= bm.bmapwidth || by >= bm.bmapheight) return NO_LINES;
  return bm.blocklists[by * bm.bmapwidth + bx]!;
}
