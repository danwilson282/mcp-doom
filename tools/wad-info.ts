/**
 * wad-info: look inside a WAD from the terminal.
 *
 *   npm run wad-info -- <wad>          header, maps, namespace counts
 *   npm run wad-info -- <wad> MAP01    a map's ten lumps + a level summary
 *   npm run wad-info -- <wad> PLAYPAL  one lump: where it is + a hexdump
 *
 * A bare file name is also looked for in wads/. All the formatting lives in
 * `wadInfo`, a pure function the tests call directly; `main` only does I/O.
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isSubsector, type Level, loadLevel, type Node, subsectorNum } from '../src/core/map';
import { BOXBOTTOM, BOXLEFT, BOXRIGHT, BOXTOP, type BBox, fromFixed } from '../src/core/math';
import { getMapLumps, isMapName, listMaps, lumpsBetween, MAP_LUMP_ORDER, NAMESPACES, Wad } from '../src/core/wad';

/** `hexdump -C` style: offset, 16 bytes in two groups of 8, printable ASCII. */
export function hexdump(bytes: Uint8Array, maxBytes = 256): string {
  if (bytes.length === 0) return '(0 bytes: a marker lump)';
  const hex = (b: number) => b.toString(16).padStart(2, '0');
  const rows: string[] = [];
  const shown = Math.min(bytes.length, maxBytes);
  for (let at = 0; at < shown; at += 16) {
    const row = bytes.subarray(at, Math.min(at + 16, shown));
    const left = [...row.subarray(0, 8)].map(hex).join(' ');
    const right = [...row.subarray(8)].map(hex).join(' ');
    const ascii = [...row].map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');
    rows.push(`${at.toString(16).padStart(8, '0')}  ${`${left}  ${right}`.padEnd(48)}  |${ascii}|`);
  }
  if (bytes.length > shown) rows.push(`… ${bytes.length - shown} more bytes`);
  return rows.join('\n');
}

/** The text wad-info prints: a summary, a map's lumps, or one lump. */
export function wadInfo(wad: Wad, label: string, query?: string): string {
  if (query === undefined) return summary(wad, label);
  if (isMapName(query.toUpperCase()) && listMaps(wad).includes(query.toUpperCase())) {
    return mapView(wad, query);
  }
  return lumpView(wad, query);
}

function summary(wad: Wad, label: string): string {
  const { type, numlumps, infotableofs } = wad.header;
  const maps = listMaps(wad);
  const lines = [
    label,
    `  type       ${type}`,
    `  lumps      ${numlumps}`,
    `  directory  at offset ${infotableofs} (0x${infotableofs.toString(16)})`,
    '',
    `maps (${maps.length})`,
  ];
  for (let i = 0; i < maps.length; i += 8) lines.push(`  ${maps.slice(i, i + 8).join(' ')}`);
  if (maps.length === 0) lines.push('  (none)');

  lines.push('', 'namespaces');
  for (const { label: ns, start, end } of NAMESPACES) {
    const head = `  ${ns.padEnd(8)} ${`${start}…${end}`.padEnd(15)}`;
    const range = tryRange(wad, start, end);
    if (range === undefined) {
      lines.push(`${head} not present`);
      continue;
    }
    const subMarkers = range.filter((i) => isSubMarker(wad, i)).length;
    lines.push(
      `${head} ${String(range.length).padStart(5)} lumps` +
        (subMarkers > 0 ? ` (${subMarkers} sub-markers)` : ''),
    );
  }
  return lines.join('\n');
}

function mapView(wad: Wad, mapName: string): string {
  const map = getMapLumps(wad, mapName);
  const row = (ml: string, lump: string, name: string, size: string, offset: string) =>
    `  ${ml.padStart(2)}  ${lump.padStart(5)}  ${name.padEnd(8)}  ${size.padStart(11)}  ${offset}`;
  const lines = [`${map.name}: marker at lump ${map.marker}`, row('ML', 'lump', 'name', 'size', 'offset')];
  MAP_LUMP_ORDER.forEach((name, i) => {
    const index = map.lumps[name];
    const { size, filepos } = wad.lumps[index]!;
    lines.push(row(String(i + 1), String(index), name, `${size} bytes`, String(filepos)));
  });
  lines.push('', ...levelSummary(wad, map.name));
  return lines.join('\n');
}

/** What `loadLevel` makes of the map: counts, the root node, the player start. */
function levelSummary(wad: Wad, mapName: string): string[] {
  let level: Level;
  try {
    level = loadLevel(wad, mapName);
  } catch (err) {
    return [`level: could not load (${err instanceof Error ? err.message : String(err)})`];
  }
  const { vertexes, lines, sides, sectors, segs, subsectors, nodes, things } = level;
  const out = [
    'level',
    `  vertexes ${vertexes.length} · lines ${lines.length} · sides ${sides.length} · sectors ${sectors.length}`,
    `  segs ${segs.length} · subsectors ${subsectors.length} · nodes ${nodes.length} · things ${things.length}`,
    '',
  ];

  const root = nodes.at(-1);
  if (root === undefined) {
    out.push('no nodes: the whole map is subsector 0');
  } else {
    const xy = (x: number, y: number): string => `(${fromFixed(x)},${fromFixed(y)})`;
    out.push(
      `root node ${nodes.length - 1} (the last of ${nodes.length})`,
      `  partition ${xy(root.x, root.y)} heading ${xy(root.dx, root.dy)}`,
      `  right: ${childLabel(root, 0)}  box ${boxLabel(root.bbox[0])}`,
      `  left:  ${childLabel(root, 1)}  box ${boxLabel(root.bbox[1])}`,
    );
  }

  const start = things.find((t) => t.type === 1);
  out.push(
    '',
    start === undefined
      ? 'player 1 start: none'
      : `player 1 start: (${start.x},${start.y}) facing ${start.angle}°${compass(start.angle)}`,
  );
  return out;
}

function childLabel(node: Node, side: 0 | 1): string {
  const child = node.children[side];
  return isSubsector(child) ? `subsector ${subsectorNum(child)}` : `node ${child}`;
}

function boxLabel(box: BBox): string {
  const f = fromFixed;
  return `x ${f(box[BOXLEFT])}..${f(box[BOXRIGHT])}, y ${f(box[BOXBOTTOM])}..${f(box[BOXTOP])}`;
}

/** " (north)" for the four main directions, else nothing. */
function compass(degrees: number): string {
  const name = { 0: 'east', 90: 'north', 180: 'west', 270: 'south' }[degrees];
  return name === undefined ? '' : ` (${name})`;
}

function lumpView(wad: Wad, name: string): string {
  const bytes = wad.getLump(name); // throws "lump not found"
  const index = wad.findLumpIndex(name);
  const { name: stored, filepos } = wad.lumps[index]!;
  const ns = NAMESPACES.find(({ start, end }) => tryRange(wad, start, end)?.includes(index));
  const copies = wad.lumps.filter((l) => l.name === stored).length;
  return [
    `${stored}: lump ${index} of ${wad.lumps.length} · ${bytes.length} bytes at offset ${filepos}`,
    `  namespace: ${ns?.label ?? 'none'}` +
      (copies > 1 ? ` · ${copies} lumps share this name (showing the last)` : ''),
    '',
    hexdump(bytes),
  ].join('\n');
}

/** `lumpsBetween`, or undefined if the WAD doesn't have both markers. */
function tryRange(wad: Wad, start: string, end: string): number[] | undefined {
  if (wad.findLumpIndex(start) < 0 || wad.findLumpIndex(end) < 0) return undefined;
  return lumpsBetween(wad, start, end);
}

function isSubMarker(wad: Wad, index: number): boolean {
  const { name, size } = wad.lumps[index]!;
  return size === 0 && /_(START|END)$/.test(name);
}

/** Finds the WAD: the path as given, or a bare file name inside wads/. */
function resolveWadPath(arg: string): string {
  if (existsSync(arg)) return arg;
  const inWads = join(import.meta.dirname, '..', 'wads', arg);
  if (existsSync(inWads)) return inWads;
  throw new Error(`wad-info: ${arg} not found (see wads/README.md)`);
}

function main(args: string[]): void {
  const [file, query] = args;
  if (file === undefined) {
    console.error('usage: npm run wad-info -- <wad> [lump|map]');
    process.exitCode = 1;
    return;
  }
  try {
    const path = resolveWadPath(file);
    // Copy into a fresh ArrayBuffer: a Node Buffer may be a window on a pooled one.
    const wad = Wad.fromBuffer(new Uint8Array(readFileSync(path)).buffer);
    console.log(wadInfo(wad, basename(path), query));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

// Run only when executed as a script, not when imported by the tests.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
