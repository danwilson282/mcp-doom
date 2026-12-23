// The music: what a song is once it's been read, and which one each level
// plays. The music half of our s_sound.c and sounds.c.
//
// A song is instructions ("play this note"), not a recording. The lump is
// MUS in the commercial WADs and MIDI in Freedoom; both become the same
// list. Times are plain numbers of seconds: music is for the ears only, and
// never touches the sim.
import { mapNumber } from '../game/mapOrder';
import type { Wad } from '../wad/Wad';
import { isMidi, parseMidi } from './midi';
import { isMus, parseMus } from './mus';

/** What to do, in MIDI's terms. */
export type MusicAction =
  /** Start a note: 60 is middle C, one up a semitone. `velocity` is how hard, 1 to 127. On the percussion channel the note picks a drum. */
  | { readonly type: 'on'; readonly note: number; readonly velocity: number }
  /** Let a note go. */
  | { readonly type: 'off'; readonly note: number }
  /** Change the channel's instrument, 0 to 127 (General MIDI's list). */
  | { readonly type: 'program'; readonly program: number }
  /** Turn one of the channel's knobs, to 0–127: 7 is volume, 10 is left and right, 64 the sustain pedal. */
  | { readonly type: 'controller'; readonly controller: number; readonly value: number }
  /** Slide the channel's notes off pitch: 0 to 16383, 8192 for none. */
  | { readonly type: 'bend'; readonly value: number };

/** An action, on one of 16 channels, `time` seconds from the start. */
export type MusicEvent = MusicAction & { readonly time: number; readonly channel: number };

export interface Song {
  /** In order of time. */
  readonly events: readonly MusicEvent[];
  /** Seconds until it's over, and starts again. */
  readonly length: number;
}

/** The channel whose notes are drums. */
export const PERCUSSION = 9;

/**
 * Reads the song in lump `name`, or null if the WAD has none. The lump half
 * of `S_ChangeMusic` (s_sound.c).
 */
export function loadSong(wad: Wad, name: string): Song | null {
  if (wad.findLumpIndex(name) < 0) return null;
  const lump = wad.getLump(name);
  if (isMus(lump)) return parseMus(lump);
  if (isMidi(lump)) return parseMidi(lump);
  throw new Error(`${name}: neither MUS nor MIDI`);
}

/**
 * The songs of MAP01 to MAP32. Data ported from linuxdoom-1.10's sounds.c
 * (`S_music`) and, below, s_sound.c (`spmus`), Copyright (C) 1993-1996 id
 * Software, Inc., GPL-2.0.
 */
const MAP_SONGS = [
  'RUNNIN', 'STALKS', 'COUNTD', 'BETWEE', 'DOOM', 'THE_DA', 'SHAWN', 'DDTBLU', 'IN_CIT', 'DEAD',
  'STLKS2', 'THEDA2', 'DOOM2', 'DDTBL2', 'RUNNI2', 'DEAD2', 'STLKS3', 'ROMERO', 'SHAWN2', 'MESSAG',
  'COUNT2', 'DDTBL3', 'AMPIE', 'THEDA3', 'ADRIAN', 'MESSG2', 'ROMER2', 'TENSE', 'SHAWN3', 'OPENIN',
  'EVIL', 'ULTIMA',
];
/** Episode 4 came later, and borrows. */
const EPISODE4_SONGS = ['E3M4', 'E3M2', 'E3M3', 'E1M5', 'E2M7', 'E2M4', 'E2M6', 'E2M5', 'E1M9'];

/** The lump with the music for `map`, or null if vanilla has none. The start of a level's half of `S_Start` (s_sound.c). */
export function levelMusic(map: string): string | null {
  const [, episode] = /^E([1-4])M[1-9]$/.exec(map) ?? [];
  if (episode && episode !== '4') return `D_${map}`;
  const song = episode ? EPISODE4_SONGS[mapNumber(map) - 1] : map.startsWith('MAP') ? MAP_SONGS[mapNumber(map) - 1] : undefined;
  return song ? `D_${song}` : null;
}
