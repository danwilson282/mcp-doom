import { describe, expect, it } from '@jest/globals';
import { noKeys } from '../../core/game';
import { DEFAULT_BINDINGS, KeyboardInput, MouseInput, toKeyEvent } from './input';

describe('DEFAULT_BINDINGS', () => {
  it('are vanilla’s default keys (m_misc.c defaults), by physical key code', () => {
    expect(DEFAULT_BINDINGS).toMatchObject({
      ArrowUp: 'forward',
      ArrowDown: 'backward',
      ArrowLeft: 'turnLeft',
      ArrowRight: 'turnRight',
      Comma: 'strafeLeft',
      Period: 'strafeRight',
      AltLeft: 'strafe',
      ShiftLeft: 'speed',
      ControlLeft: 'fire',
      Space: 'use',
    });
  });

  it('binds the number keys 1–8 to the weapon keys', () => {
    expect(DEFAULT_BINDINGS).toMatchObject({ Digit1: 'weapon1', Digit3: 'weapon3', Digit8: 'weapon8' });
  });
});

describe('KeyboardInput', () => {
  it('holds nothing at first', () => {
    expect(new KeyboardInput().keys()).toEqual(noKeys());
  });

  it('a key is held from keydown to keyup', () => {
    const input = new KeyboardInput();
    input.keyDown('ArrowUp');
    input.keyDown('ShiftLeft');
    expect(input.keys()).toEqual({ ...noKeys(), forward: true, speed: true });
    input.keyUp('ArrowUp');
    expect(input.keys()).toEqual({ ...noKeys(), speed: true });
  });

  it('says whether a key is bound, so the shell knows to preventDefault', () => {
    const input = new KeyboardInput();
    expect(input.keyDown('Space')).toBe(true);
    expect(input.keyDown('KeyQ')).toBe(false);
    expect(input.keys()).toEqual({ ...noKeys(), use: true });
  });

  it('two keys bound to one action: releasing one keeps the action held', () => {
    const input = new KeyboardInput();
    input.keyDown('ShiftLeft');
    input.keyDown('ShiftRight');
    input.keyUp('ShiftLeft');
    expect(input.keys().speed).toBe(true);
  });

  it('key repeat (keydown again without keyup) changes nothing', () => {
    const input = new KeyboardInput();
    input.keyDown('ArrowLeft');
    input.keyDown('ArrowLeft');
    input.keyUp('ArrowLeft');
    expect(input.keys().turnLeft).toBe(false);
  });

  it('clear releases everything, for when the window loses focus mid-press', () => {
    const input = new KeyboardInput();
    input.keyDown('ArrowUp');
    input.keyDown('ControlLeft');
    input.clear();
    expect(input.keys()).toEqual(noKeys());
  });

  it('takes custom bindings', () => {
    const input = new KeyboardInput({ KeyW: 'forward' });
    input.keyDown('KeyW');
    expect(input.keyDown('ArrowUp')).toBe(false);
    expect(input.keys()).toEqual({ ...noKeys(), forward: true });
  });
});

describe('toKeyEvent', () => {
  const press = (key: string, mods: { ctrlKey?: boolean; metaKey?: boolean } = {}) =>
    toKeyEvent('keydown', { key, ctrlKey: false, metaKey: false, ...mods })?.key;
  it('names the menu keys, and gives letters small', () => {
    expect(['ArrowUp', 'Enter', 'Escape', 'Y', 'y', ' '].map((k) => press(k))).toEqual(['up', 'enter', 'escape', 'y', 'y', ' ']);
  });
  it('leaves modifiers, function keys and browser shortcuts alone', () => {
    expect([press('Shift'), press('F5'), press('r', { metaKey: true }), press('r', { ctrlKey: true })]).toEqual([undefined, undefined, undefined, undefined]);
    expect(press('Escape', { ctrlKey: true })).toBe('escape'); // Ctrl is fire: it may well be held
  });
});

describe('MouseInput', () => {
  it('adds up the movement between tics, four counts a pixel, up positive; then starts again', () => {
    const mouse = new MouseInput();
    mouse.move(3, -2);
    mouse.move(2, -1);
    expect(mouse.take()).toEqual({ x: 20, y: 12 });
    expect(mouse.take()).toEqual({ x: 0, y: 0 });
  });

  it('left fires, right strafes, middle walks, along with the keys held', () => {
    const mouse = new MouseInput();
    const keys = { ...noKeys(), forward: true };
    expect(mouse.addTo(keys)).toEqual(keys);
    mouse.down(0);
    mouse.down(2);
    expect(mouse.addTo(keys)).toEqual({ ...keys, fire: true, strafe: true });
    mouse.up(0);
    mouse.down(1);
    expect(mouse.addTo(noKeys())).toEqual({ ...noKeys(), strafe: true, forward: true });
    mouse.move(5, 5);
    mouse.clear();
    expect([mouse.addTo(noKeys()), mouse.take()]).toEqual([noKeys(), { x: 0, y: 0 }]);
  });
});
