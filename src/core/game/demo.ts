// Demos: a recorded game, kept as the input of every tic and nothing else.
// Our G_DoPlayDemo and G_ReadDemoTiccmd (g_game.c). `Game#playDemo` plays one.
//
// Nothing in the file says what happened. That only comes out the same if the
// whole sim does the same thing, down to the last bit, for the same input.
import { listMaps } from '../wad/namespaces';
import type { Wad } from '../wad/Wad';
import { type Skill, SKILLS } from './skill';
import type { TicCmd } from './ticcmd';

/** The game version that recorded it: 1.9, the last (`VERSION`). An older one's rules differ, so it wouldn't stay in sync. */
const VERSION = 109;
/** Where a cmd would start, this ends the demo (`DEMOMARKER`). As a cmd it'd be a forward speed of -128, which nobody can reach. */
const DEMOMARKER = 0x80;
/** The version, skill, episode, map, four switches, whose eyes, and which of the four players are in. */
const HEADER_SIZE = 13;
/** Set in `buttons` when they carry a pause or a save instead of the player's buttons (`BT_SPECIAL`, d_event.h). */
const BT_SPECIAL = 0x80;

/** What a demo lump says. */
export interface Demo {
  readonly skill: number;
  readonly episode: number;
  readonly map: number;
  readonly deathmatch: boolean;
  readonly respawn: boolean;
  readonly fast: boolean;
  readonly nomonsters: boolean;
  readonly consoleplayer: number;
  readonly players: readonly boolean[];
  /** One a tic. */
  readonly cmds: readonly TicCmd[];
}

/** A demo that `Game#playDemo` can play. */
export interface PlayableDemo extends Demo {
  readonly skill: Skill;
  /** The map it was recorded on, as the WAD calls it. */
  readonly mapName: string;
}

/** Reads a demo lump. Throws if it's from another version, or has no end. */
export function parseDemo(bytes: Uint8Array): Demo {
  if (bytes[0] !== VERSION) throw new Error(`Demo: made by version ${bytes[0]}, not ${VERSION}`);
  if (bytes.length < HEADER_SIZE) throw new Error('Demo: cut short in its header');
  const signed = (at: number): number => (bytes[at]! << 24) >> 24;
  const flag = (at: number): boolean => bytes[at] !== 0;

  const cmds: TicCmd[] = [];
  let at = HEADER_SIZE;
  for (; bytes[at] !== DEMOMARKER; at += 4) {
    if (at + 4 > bytes.length) throw new Error(`Demo: cut short after ${cmds.length} tics`);
    cmds.push({
      forwardmove: signed(at),
      sidemove: signed(at + 1),
      // VANILLA QUIRK: only the top half of the turn is stored, so a recorded
      // player turns in steps of 256 (1.4 degrees). The recorder rounds the
      // cmd it's playing with too, so the recording still matches the game.
      angleturn: signed(at + 2) << 8,
      buttons: bytes[at + 3]!,
    });
  }
  return {
    skill: bytes[1]!,
    episode: bytes[2]!,
    map: bytes[3]!,
    deathmatch: flag(4),
    respawn: flag(5),
    fast: flag(6),
    nomonsters: flag(7),
    consoleplayer: bytes[8]!,
    players: [flag(9), flag(10), flag(11), flag(12)],
    cmds,
  };
}

/**
 * Reads the demo `name` from `wad`. Throws if the engine lacks something it
 * needs: playing on would only show a desync.
 */
export function loadDemo(wad: Wad, name: string): PlayableDemo {
  const demo = parseDemo(wad.getLump(name));
  const cant = (why: string): Error => new Error(`Demo ${name}: ${why}`);
  const players = demo.players.filter(Boolean).length;
  if (players !== 1 || !demo.players[0] || demo.consoleplayer !== 0) throw cant(`has ${players} players; we play one, the first`);
  if (demo.deathmatch) throw cant('is a deathmatch');
  if (demo.fast) throw cant('was recorded with -fast');
  if (demo.respawn) throw cant('was recorded with -respawn');
  if (demo.cmds.some(({ buttons }) => buttons & BT_SPECIAL)) throw cant('pauses or saves the game');
  const skill = SKILLS[demo.skill];
  if (skill === undefined) throw cant(`has skill ${demo.skill}`);
  const maps = listMaps(wad);
  const mapName = maps.some((map) => map.startsWith('MAP')) ? `MAP${String(demo.map).padStart(2, '0')}` : `E${demo.episode}M${demo.map}`;
  if (!maps.includes(mapName)) throw cant(`is on ${mapName}, which the WAD lacks`);
  return { ...demo, skill, mapName };
}
