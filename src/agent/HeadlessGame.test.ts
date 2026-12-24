import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../test/helpers/describeIfWad';
import { BT_ATTACK, emptyTicCmd, sk_easy, sk_hard, type TicCmd } from '../core/game';
import { ANG180, FRACUNIT } from '../core/math';
import { mobjinfo, mobjType } from '../core/sim/info';
import { spawnMobj } from '../core/sim';
import { checkCmd, HeadlessGame, type Snapshot } from './HeadlessGame';
import { loadoutFor } from './loadout';
import { thingsInView } from './view/things';

const cmd = (c: Partial<TicCmd>): TicCmd => ({ ...emptyTicCmd(), ...c });
const RUN = cmd({ forwardmove: 50 });
const TURN = cmd({ angleturn: 1280 });
const FIRE = cmd({ buttons: BT_ATTACK });

describe('checkCmd', () => {
  it('lets through what a player could do, and nothing else', () => {
    expect(() => checkCmd(cmd({ forwardmove: -50, sidemove: 50, angleturn: -32768, buttons: 127 }))).not.toThrow();
    for (const bad of [{ forwardmove: 51 }, { sidemove: 0.5 }, { angleturn: 32768 }, { buttons: 128 }, { forwardmove: NaN }]) {
      expect(() => checkCmd(cmd(bad))).toThrow(Object.keys(bad)[0]);
    }
  });
});

describeIfWad('freedoom2.wad', 'HeadlessGame', (wadPath) => {
  const wad = new Uint8Array(readFileSync(wadPath)).buffer;
  const open = (): HeadlessGame => new HeadlessGame({ wad, map: 'MAP01', skill: sk_hard });

  it('starts on the map, before the first tic', () => {
    const seen = open().observe();
    expect(seen).toMatchObject({ tic: 0, gamestate: 'level', map: 'MAP01', palette: 0, problem: null, stats: { health: 100 }, kills: { found: 0 } });
    expect(seen.kills.total).toBeGreaterThan(0);
    expect(seen.framebuffer).toHaveLength(320 * 200);
    expect(new Set(seen.framebuffer).size).toBeGreaterThan(20); // a picture, not one colour
  });

  it('steps: each cmd in turn, for n tics', () => {
    const [a, b] = [open(), open()];
    const start = a.observe().position;
    const seen = a.step([RUN, TURN], 10);
    for (let i = 0; i < 10; i++) b.step(RUN);
    for (let i = 0; i < 10; i++) b.step(TURN);
    expect(seen.tic).toBe(20);
    expect(b.observe()).toEqual(seen);
    expect(b.hash()).toBe(a.hash());
    expect(Math.hypot(seen.position.x - start.x, seen.position.y - start.y)).toBeGreaterThan(50);
    expect((seen.position.angle - start.angle + 360) % 360).toBeCloseTo(70, 0); // 10 tics × 1280 of 65536
  });

  it('looking changes nothing, and what you were given stays as it was', () => {
    const [watched, blind] = [open(), open()];
    const first = watched.observe();
    const pixels = first.framebuffer.slice();
    for (let i = 0; i < 40; i++) watched.step(RUN);
    blind.step(RUN, 40);
    expect(watched.hash()).toBe(blind.hash());
    expect(watched.observe()).toEqual(blind.observe());
    expect(first.framebuffer).toEqual(pixels);
  });

  it('two sessions side by side don’t disturb each other', () => {
    const [alone, a, b] = [open(), open(), new HeadlessGame({ wad, map: 'MAP02', skill: sk_easy })];
    alone.step(RUN, 30);
    for (let i = 0; i < 30; i++) {
      a.step(RUN);
      b.step(FIRE);
    }
    expect(a.observe()).toEqual(alone.observe());
    expect(b.observe().map).toBe('MAP02');
  });

  it('snapshot and restore: back to exactly the same place, as often as you like', () => {
    const session = open();
    session.step([RUN, TURN, FIRE], 20);
    const here = session.observe();
    const saved = session.snapshot();
    const left = session.step(TURN, 50);
    session.step(RUN, 50);
    expect(session.restore(saved)).toEqual(here);
    expect(session.step(TURN, 50)).toEqual(left);
  });

  it('a snapshot is plain JSON, and opens in another session', () => {
    const session = open();
    const here = session.step([RUN, FIRE], 30);
    const other = new HeadlessGame({ wad, map: 'MAP02' });
    expect(other.restore(JSON.parse(JSON.stringify(session.snapshot())) as Snapshot)).toEqual(here);
  });

  it('a snapshot that doesn’t come out the same is an error, and the session stays where it was', () => {
    const session = open();
    const before = session.step(RUN, 10);
    expect(() => session.restore({ ...session.snapshot(), hash: 1 })).toThrow(/different/);
    expect(session.observe()).toEqual(before);
  });

  it('starts with a loadout, and again after a restart; without one, with a pistol', () => {
    const loadout = loadoutFor('MAP14', sk_hard);
    const game = new HeadlessGame({ wad, map: 'MAP14', skill: sk_hard, loadout });
    const first = game.observe();
    expect(first.stats).toMatchObject({ ammo: [...loadout.ammo], readyweapon: loadout.ready, armorpoints: 100 });
    const played = game.step([FIRE, RUN], 30);
    game.restart();
    expect(game.observe()).toEqual(first);
    expect(game.step([FIRE, RUN], 30)).toEqual(played); // the same random numbers too
    expect(open().observe().stats).toMatchObject({ ammo: [50, 0, 0, 0], readyweapon: 1 });
  });

  it('a snapshot has the loadout in it: without it, the replay goes wrong', () => {
    const game = new HeadlessGame({ wad, map: 'MAP14', skill: sk_hard, loadout: loadoutFor('MAP14', sk_hard) });
    const here = game.step(FIRE, 60);
    const saved = JSON.parse(JSON.stringify(game.snapshot())) as Snapshot;
    expect(open().restore(saved)).toEqual(here);
    expect(() => open().restore({ ...saved, loadout: null })).toThrow(/different/);
  });

  it('a bad cmd is an error before anything runs; so are a bad count and an unknown map', () => {
    const session = open();
    expect(() => session.step([RUN, cmd({ forwardmove: 99 })])).toThrow(/forwardmove/);
    expect(() => session.step(RUN, 0)).toThrow(/tics/);
    expect(session.observe().tic).toBe(0);
    expect(() => new HeadlessGame({ wad, map: 'MAP99' })).toThrow(/MAP99/);
  });

  it('sees what’s in front, not what’s behind or out of sight', () => {
    const { game } = open();
    const { mo } = game.player!;
    const at = (distance: number): string[] => {
      const x = mo.x + Math.round(Math.cos((mo.angle / 2 ** 31) * Math.PI) * distance) * FRACUNIT;
      const y = mo.y + Math.round(Math.sin((mo.angle / 2 ** 31) * Math.PI) * distance) * FRACUNIT;
      const imp = spawnMobj(game.world!, x, y, mo.z, mobjinfo[mobjType('MT_TROOP')]!);
      const seen = thingsInView(game).filter((t) => t.type === 'MT_TROOP' && Math.abs(t.distance - Math.abs(distance)) < 2);
      imp.health = 0;
      return seen.map((t) => `${t.kind} ${Math.round(t.bearing)}`);
    };
    expect(at(48)).toEqual(['monster 0']);
    mo.angle = (mo.angle + ANG180) >>> 0;
    expect(at(-48)).toEqual([]);
  });
});

describeIfWad('DOOM1.WAD', 'the shareware WAD', (wadPath) => {
  it('its things are described by its own pictures', () => {
    const game = new HeadlessGame({ wad: new Uint8Array(readFileSync(wadPath)).buffer, map: 'E1M1' });
    expect(game.looks['MT_MISC2']).toBe('small blue flask');
  });
});

describeIfWad('freedoom2.wad', 'Freedoom', (wadPath) => {
  it('its things are described by its own pictures', () => {
    const game = new HeadlessGame({ wad: new Uint8Array(readFileSync(wadPath)).buffer, map: 'MAP01' });
    expect(game.looks['MT_MISC2']).toBe('small green flask');
  });
});
