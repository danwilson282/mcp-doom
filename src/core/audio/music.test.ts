import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { listMaps, Wad } from '../wad';
import { levelMusic, loadSong, type MusicEvent, type Song } from './music';

// The same tune twice: on channel 1 with instrument 30, note 60 for a second, then a drum.
const MUS = Uint8Array.of(
  ...[0x4d, 0x55, 0x53, 0x1a, 16, 0, 16, 0, 2, 0, 0, 0, 0, 0, 0, 0],
  ...[0x41, 0, 30, 0x91, 60 | 0x80, 100, 0x81, 0x0c], // instrument, note on, wait 140
  ...[0x01, 60, 0x9f, 38 | 0x80, 90, 70, 0x60], // note off, drum, wait 70, end
);
const MIDI = Uint8Array.of(
  ...[0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 100], // 100 ticks a beat, so 200 a second
  ...[0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 24],
  ...[0, 0xc1, 30, 0, 0x91, 60, 100, 0x81, 0x48, 0x81, 60, 0, 0, 0x99, 38, 90, 100, 0xff, 0x2f, 0],
  ...[0, 0, 0, 0],
);

describe('loadSong', () => {
  const wad = Wad.fromBuffer(buildWad([{ name: 'D_ONE', data: MUS }, { name: 'D_TWO', data: MIDI }, { name: 'D_BAD', data: Uint8Array.of(1, 2, 3, 4) }]));

  it('the same tune as MUS and as MIDI is the same song', () => {
    const song = loadSong(wad, 'D_ONE');
    expect(song).toEqual({
      events: [
        { time: 0, channel: 1, type: 'program', program: 30 },
        { time: 0, channel: 1, type: 'on', note: 60, velocity: 100 },
        { time: 1, channel: 1, type: 'off', note: 60 },
        { time: 1, channel: 9, type: 'on', note: 38, velocity: 90 },
      ],
      length: 1.5,
    });
    expect(loadSong(wad, 'D_TWO')).toEqual(song);
  });

  it('null if the WAD doesn’t have it; an error if it’s neither format', () => {
    expect(loadSong(wad, 'D_NONE')).toBeNull();
    expect(() => loadSong(wad, 'D_BAD')).toThrow(/D_BAD/);
  });
});

describe('levelMusic (S_Start)', () => {
  it('MAPxx levels go down the list; ExMy ones have their own', () => {
    expect(['MAP01', 'MAP02', 'MAP30', 'MAP32'].map(levelMusic)).toEqual(['D_RUNNIN', 'D_STALKS', 'D_OPENIN', 'D_ULTIMA']);
    expect(['E1M1', 'E2M9', 'E3M8'].map(levelMusic)).toEqual(['D_E1M1', 'D_E2M9', 'D_E3M8']);
  });

  it('episode 4, added later, borrows from the first three', () => {
    expect(['E4M1', 'E4M4', 'E4M9'].map(levelMusic)).toEqual(['D_E3M4', 'D_E1M5', 'D_E1M9']);
  });

  it('null for a map vanilla has no music for', () => {
    expect(['MAP33', 'E5M1', 'TITLEMAP'].map(levelMusic)).toEqual([null, null, null]);
  });
});

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function describeEvent(e: MusicEvent): string {
  const at = `${e.time.toFixed(3).padStart(7)}s  ch ${String(e.channel).padStart(2)}  `;
  switch (e.type) {
    case 'on':
      return `${at}${e.channel === 9 ? `drum ${e.note}` : `play ${NOTES[e.note % 12]}${Math.floor(e.note / 12) - 1}`} at ${e.velocity}`;
    case 'off':
      return `${at}stop ${e.channel === 9 ? e.note : `${NOTES[e.note % 12]}${Math.floor(e.note / 12) - 1}`}`;
    case 'program':
      return `${at}instrument ${e.program}`;
    case 'controller':
      return `${at}controller ${e.controller} = ${e.value}`;
    case 'bend':
      return `${at}bend ${e.value - 8192}`;
  }
}

describeIfWad('freedoom2.wad', 'Freedoom 2’s music', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  it('MAP01’s (printed: its instruments, and its first notes)', () => {
    const { events, length } = loadSong(wad, levelMusic('MAP01')!)!;
    const rows = [
      `D_RUNNIN: ${events.length} events, ${length.toFixed(1)} seconds`,
      ...new Set(events.filter((e) => e.type === 'program').map(describeEvent)), // some are there several times
      '...',
      ...events.filter((e) => e.type === 'on' || e.type === 'off').slice(0, 12).map(describeEvent),
    ];
    console.log(rows.join('\n'));
    expect(events.filter((e) => e.type === 'on').length).toBeGreaterThan(500);
    expect(length).toBeGreaterThan(30);
  });

  it('every level has a song, and each is sound: in order, and every note let go', () => {
    for (const map of listMaps(wad)) checkSong(loadSong(wad, levelMusic(map)!), map);
  });

  it('the rest of its music can be read too', () => checkAllMusic(wad));
});

describeIfWad('freedoom1.wad', 'Freedoom 1’s music', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  it('every level has a song, and each is sound', () => {
    for (const map of listMaps(wad)) checkSong(loadSong(wad, levelMusic(map)!), map);
  });

  it('the rest of its music can be read too', () => checkAllMusic(wad));
});

/** Every D_ lump: the levels', the title's, the intermission's and the finale's. */
function checkAllMusic(wad: Wad): void {
  const names = wad.lumps.map((l) => l.name).filter((name) => name.startsWith('D_'));
  expect(names.length).toBeGreaterThan(30);
  expect(names.filter((name) => !loadSong(wad, name)?.events.some((e) => e.type === 'on'))).toEqual([]);
}

function checkSong(song: Song | null, map: string): void {
  const { events, length } = song!;
  const problems: string[] = [];
  const held = new Set<string>();
  events.forEach((e, i) => {
    if (e.time < (events[i - 1]?.time ?? 0) || e.time > length) problems.push(`event ${i} out of order`);
    if (e.type === 'on') held.add(`${e.channel} ${e.note}`);
    if (e.type === 'off') held.delete(`${e.channel} ${e.note}`);
  });
  if (length < 5 || length > 900) problems.push(`${length} seconds`);
  if (held.size) problems.push(`held for ever: ${[...held].join(', ')}`);
  expect([map, problems]).toEqual([map, []]);
}
