import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { createSession } from './Session';

// The game itself is tested in src/agent/HeadlessGame.test.ts, and the
// picture, against the browser's, in e2e/headless.spec.ts.
describeIfWad('freedoom2.wad', 'Session', (wadPath) => {
  it('writes a PNG', () => {
    const session = createSession({ wad: new Uint8Array(readFileSync(wadPath)).buffer, map: 'MAP01' });
    expect([...session.screenshot().subarray(1, 4)]).toEqual([80, 78, 71]);
  });
});
