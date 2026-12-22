import { describe, expect, it } from '@jest/globals';
import { noKeys } from '../../core/game';
import { DEFAULT_BINDINGS, KeyboardInput } from './input';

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
