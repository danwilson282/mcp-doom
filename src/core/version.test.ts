import { describe, expect, it } from '@jest/globals';
import { ENGINE_NAME, engineBanner } from './version';

describe('engineBanner', () => {
  it('combines name and version', () => {
    expect(engineBanner()).toBe(`${ENGINE_NAME} 0.0.0`);
  });
});
