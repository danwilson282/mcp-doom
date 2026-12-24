import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../test/helpers/describeIfWad';
import { DOOR_SECTOR, doorMap } from '../../test/helpers/doorMap';
import type { MapSpec } from '../../test/helpers/mapBuilder';
import { specRun } from '../../test/helpers/specRun';
import { TWO_ROOM_MAP } from '../../test/helpers/twoRoomMap';
import { sk_medium, stateHash } from '../core/game';
import { ANG90 } from '../core/math';
import { wp_pistol } from '../core/sim';
import { HeadlessGame } from './HeadlessGame';
import { type Loadout, loadoutFor } from './loadout';
import { Run } from './run';
import { SlipError } from './slip';
import { playTurn } from './turn';

const KIT: Loadout = { ...loadoutFor('MAP04', sk_medium), armor: { type: 0, points: 0 } };
const ANY_SKILL = 7;
const IMP = 3001;
const BARREL = 2035;

interface Room {
  /** Which way the player faces: 90 is north. Things to the east are out of view. */
  angle?: number;
  things?: MapSpec['things'];
  /** The west room's sector special. */
  floor?: number;
  /** The special of the line between the rooms. */
  line?: number;
}

/** The two rooms, level, with the player at (64, 64) in the west one. */
const room = ({ angle = 90, things = [], floor = 0, line = 0 }: Room = {}): Run =>
  specRun(
    {
      ...TWO_ROOM_MAP,
      sectors: [{ ...TWO_ROOM_MAP.sectors[0], special: floor }, { ...TWO_ROOM_MAP.sectors[1], floor: 0 }],
      linedefs: TWO_ROOM_MAP.linedefs.map((l, i) => (i === 6 ? { ...l, special: line } : l)),
      things: [{ x: 64, y: 64, angle, type: 1 }, ...things],
    },
    KIT,
  );
/** In the east room, with its back to the player, so it stays asleep. */
const imp = { x: 200, y: 64, angle: 0, type: IMP, options: ANY_SKILL };

describe('playTurn', () => {
  it('plays the slip to the end, and says how long it took', () => {
    const run = room();
    expect(playTurn(run, 'wait 5, right 90')).toEqual({ tics: 18, asked: 18, stopped: 'done' });
    expect(run.attempts.at(-1)!.tics).toBe(18);
    expect(run.game.player!.mo.angle).toBe(0); // from north to exactly east
    playTurn(run, 'left 90');
    expect(run.game.player!.mo.angle).toBe(ANG90);
  });

  it('70 tics with no monster in view, 17 with one', () => {
    expect(playTurn(room(), 'wait 70')).toEqual({ tics: 70, asked: 70, stopped: 'done' });
    expect(playTurn(room({ angle: 0, things: [imp] }), 'wait 70')).toEqual({ tics: 17, asked: 70, stopped: 'limit' });
    expect(playTurn(room({ angle: 0, things: [imp] }), 'wait 17')).toEqual({ tics: 17, asked: 17, stopped: 'done' });
  });

  it('a barrel is no monster, and nor is one behind you', () => {
    expect(playTurn(room({ angle: 0, things: [{ ...imp, type: BARREL }] }), 'wait 70').tics).toBe(70);
    expect(playTurn(room({ angle: 180, things: [imp] }), 'wait 70').tics).toBe(70);
  });

  it('stops on the tic a monster comes into view', () => {
    const run = room({ things: [imp] });
    // 45 degrees either side is in view; at 7 a tic, that's the 7th.
    expect(playTurn(run, 'right 90, fire 20')).toEqual({ tics: 7, asked: 33, stopped: 'monster' });
    // It's no news next time.
    expect(playTurn(run, 'right 45').stopped).toBe('done');
  });

  it('a second monster is news too', () => {
    const run = room({ angle: 0, things: [imp, { x: 64, y: 110, angle: 90, type: IMP, options: ANY_SKILL }] });
    expect(playTurn(run, 'left 90')).toMatchObject({ stopped: 'monster' });
  });

  it('one that goes out of view and back in the same turn isn’t', () => {
    expect(playTurn(room({ angle: 40, things: [imp] }), 'left 14, right 14')).toMatchObject({ stopped: 'done' });
  });

  it('stops on the tic it’s hurt', () => {
    const run = room({ floor: 7 }); // 5 damage every 32 tics
    expect(playTurn(run, 'wait 40')).toEqual({ tics: 1, asked: 40, stopped: 'hurt' });
    expect(playTurn(run, 'wait 40')).toEqual({ tics: 32, asked: 40, stopped: 'hurt' });
    expect(run.game.player!.health).toBe(90);
  });

  it('stops at a death, and at the exit', () => {
    const dying = room({ floor: 7 });
    dying.game.player!.health = dying.game.player!.mo.health = 5;
    expect(playTurn(dying, 'use, use')).toEqual({ tics: 1, asked: 4, stopped: 'died' });
    expect(() => playTurn(dying, 'use')).toThrow(/died/);
    const leaving = room({ line: 52, angle: 0 });
    expect(playTurn(leaving, 'forward 60').stopped).toBe('completed');
    expect(leaving.state).toBe('completed');
  });

  it('a bad slip changes nothing', () => {
    const run = room();
    const before = stateHash(run.game);
    expect(() => playTurn(run, 'forward 10, jump 5')).toThrow(SlipError);
    expect(stateHash(run.game)).toBe(before);
    expect(run.attempts.at(-1)!.tics).toBe(0);
  });

  it('use is a press each time: at the start of a level, twice in a slip, and again next turn', () => {
    const run = specRun(doorMap(), KIT);
    const door = run.game.level!.sectors[DOOR_SECTOR.door]!;
    playTurn(run, 'use, wait 10');
    const opening = door.ceilingheight;
    expect(opening).toBeGreaterThan(0);
    playTurn(run, 'use, wait 10'); // turns it round
    expect(door.ceilingheight).toBeLessThan(opening);
  });

  it('weapon: changes to it, in the time that takes', () => {
    const run = room();
    playTurn(run, 'weapon pistol, wait 60');
    expect(run.game.player!.readyweapon).toBe(wp_pistol);
  });
});

describeIfWad('freedoom2.wad', 'MAP14, played with slips alone', (wadPath) => {
  it('every turn says how long it lasted and why it stopped', () => {
    const run = new Run(new HeadlessGame({ wad: new Uint8Array(readFileSync(wadPath)).buffer, map: 'MAP14', skill: sk_medium, loadout: loadoutFor('MAP14', sk_medium) }));
    const lines: string[] = [];
    for (const slip of ['fire 40', 'wait 40', 'left 10 + fire', 'wait 17', 'forward 30 + strafe-right 10', 'right 180', 'forward 60', 'weapon shotgun, wait 40']) {
      if (run.state !== 'playing') break;
      const { tics, asked, stopped } = playTurn(run, slip);
      const { health, killcount } = run.game.player!;
      lines.push(`${slip.padEnd(30)} ${String(tics).padStart(2)} of ${String(asked).padStart(2)} tics  ${stopped.padEnd(9)}  health ${health}  kills ${killcount}`);
    }
    console.log(lines.join('\n'));
    expect(lines.length).toBeGreaterThan(5);
    expect(lines[0]).toContain('17 of 40 tics  limit');
  });
});
