import { expect, it } from '@jest/globals';
import { KeyboardInput } from '../input';
import { PLAY_BINDINGS } from './playing';

it('the original’s keys, with W A S D, E and Enter as well', () => {
  const keys = new KeyboardInput(PLAY_BINDINGS);
  for (const code of ['KeyW', 'KeyD', 'Enter']) expect(keys.keyDown(code)).toBe(true);
  expect(keys.keys()).toMatchObject({ forward: true, strafeRight: true, fire: true, backward: false });
  for (const code of ['ArrowUp', 'Space', 'Digit3', 'ControlLeft', 'ControlRight']) expect(keys.keyDown(code)).toBe(true);
  expect(keys.keyDown('KeyG')).toBe(false);
});
