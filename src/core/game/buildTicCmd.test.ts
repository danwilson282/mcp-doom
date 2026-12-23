import { describe, expect, it } from '@jest/globals';
import { ANGLETURN, FORWARDMOVE, type GameKeys, MAXPLMOVE, noKeys, scaleMouse, SIDEMOVE, SLOWTURNTICS, TicCmdBuilder } from './buildTicCmd';
import { BT_ATTACK, BT_CHANGE, BT_USE, BT_WEAPONSHIFT } from './ticcmd';

const held = (keys: Partial<GameKeys>): GameKeys => ({ ...noKeys(), ...keys });

describe('G_BuildTiccmd constants', () => {
  it('match g_game.c: walk/run speeds, turn speeds, slow-turn length', () => {
    expect(FORWARDMOVE).toEqual([0x19, 0x32]);
    expect(SIDEMOVE).toEqual([0x18, 0x28]);
    expect(ANGLETURN).toEqual([640, 1280, 320]);
    expect(SLOWTURNTICS).toBe(6);
    expect(MAXPLMOVE).toBe(0x32);
  });
});

describe('TicCmdBuilder', () => {
  it('no keys held: an empty cmd', () => {
    expect(new TicCmdBuilder().build(noKeys())).toEqual({ forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 });
  });

  it.each([
    ['forward', { forward: true }, 'forwardmove', 25],
    ['forward running', { forward: true, speed: true }, 'forwardmove', 50],
    ['backward', { backward: true }, 'forwardmove', -25],
    ['strafe right key', { strafeRight: true }, 'sidemove', 24],
    ['strafe left key running', { strafeLeft: true, speed: true }, 'sidemove', -40],
    ['strafe modifier + turn right', { strafe: true, turnRight: true }, 'sidemove', 24],
    ['strafe modifier + turn left', { strafe: true, turnLeft: true }, 'sidemove', -24],
  ] as const)('%s', (_name, keys, field, value) => {
    expect(new TicCmdBuilder().build(held(keys))[field]).toBe(value);
  });

  it('opposite keys cancel out', () => {
    const cmd = new TicCmdBuilder().build(held({ forward: true, backward: true, turnLeft: true, turnRight: true }));
    expect([cmd.forwardmove, cmd.angleturn]).toEqual([0, 0]);
  });

  it('strafing with the modifier does not turn', () => {
    expect(new TicCmdBuilder().build(held({ strafe: true, turnLeft: true })).angleturn).toBe(0);
  });

  it('turns slowly for the first tics a turn key is held, then at full speed', () => {
    const builder = new TicCmdBuilder();
    const turns = Array.from({ length: 8 }, () => builder.build(held({ turnLeft: true })).angleturn);
    // turnheld counts 1, 2, … and stays slow while it's below SLOWTURNTICS: 5 slow tics.
    expect(turns).toEqual([320, 320, 320, 320, 320, 640, 640, 640]);
  });

  it('turning right is negative (clockwise), and running turns twice as fast', () => {
    const builder = new TicCmdBuilder();
    const turns = Array.from({ length: 7 }, () => builder.build(held({ turnRight: true, speed: true })).angleturn);
    expect(turns).toEqual([-320, -320, -320, -320, -320, -1280, -1280]);
  });

  it('letting go of the turn keys resets the slow turn', () => {
    const builder = new TicCmdBuilder();
    for (let i = 0; i < 10; i++) builder.build(held({ turnLeft: true }));
    builder.build(noKeys());
    expect(builder.build(held({ turnLeft: true })).angleturn).toBe(320);
  });

  it('clamps sideways speed to MAXPLMOVE when strafe key and strafe modifier add up', () => {
    // VANILLA QUIRK: 40 + 40 = 80 would strafe faster than running forward; the clamp caps it at 50.
    const cmd = new TicCmdBuilder().build(held({ strafe: true, turnRight: true, strafeRight: true, speed: true }));
    expect(cmd.sidemove).toBe(MAXPLMOVE);
  });

  it('sets button bits for fire and use', () => {
    expect(new TicCmdBuilder().build(held({ fire: true })).buttons).toBe(BT_ATTACK);
    expect(new TicCmdBuilder().build(held({ fire: true, use: true })).buttons).toBe(BT_ATTACK | BT_USE);
  });

  it('a weapon key sets BT_CHANGE and its weapon number, 0 for key 1 up to 7 for key 8; the lowest key held wins', () => {
    const change = (n: number) => BT_CHANGE | (n << BT_WEAPONSHIFT);
    expect(new TicCmdBuilder().build(held({ weapon1: true })).buttons).toBe(change(0));
    expect(new TicCmdBuilder().build(held({ weapon3: true })).buttons).toBe(change(2));
    // VANILLA QUIRK: the loop runs to NUMWEAPONS − 1, so there is an 8 key, and it asks for the chainsaw (7).
    expect(new TicCmdBuilder().build(held({ weapon8: true })).buttons).toBe(change(7));
    expect(new TicCmdBuilder().build(held({ weapon2: true, weapon5: true, fire: true })).buttons).toBe(BT_ATTACK | change(1));
  });
});

describe('the mouse (G_Responder, G_BuildTiccmd)', () => {
  it('sensitivity 5 counts movement as it is; 0 halves it, 9 is 1.4 times', () => {
    expect([0, 5, 9].map((s) => scaleMouse({ x: 40, y: -40 }, s))).toEqual([{ x: 20, y: -20 }, { x: 40, y: -40 }, { x: 56, y: -56 }]);
    expect(scaleMouse({ x: 3, y: -3 }, 0)).toEqual({ x: 1, y: -1 }); // whole numbers, towards 0
  });

  it('sideways turns, 8 units each; away from you walks, up to running speed', () => {
    const build = (x: number, y: number, keys: Partial<GameKeys> = {}) => new TicCmdBuilder().build(held(keys), { x, y });
    expect(build(40, 0)).toEqual({ forwardmove: 0, sidemove: 0, angleturn: -320, buttons: 0 });
    expect(build(-40, 0).angleturn).toBe(320);
    expect([build(0, 20).forwardmove, build(0, 500).forwardmove, build(0, 20, { forward: true }).forwardmove]).toEqual([20, 50, 45]);
  });

  it('with the strafe key held, sideways steps sideways, 2 units each', () => {
    const cmd = new TicCmdBuilder().build(held({ strafe: true }), { x: 10, y: 0 });
    expect([cmd.sidemove, cmd.angleturn]).toEqual([20, 0]);
  });
});
