import { describe, expect, it } from '@jest/globals';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeIfWad } from '../test/helpers/describeIfWad';
import { headlessDemo, SCRIPT, scriptCmds } from './headless-demo';

describe('scriptCmds', () => {
  it('turns held keys into cmds, as the browser’s keyboard does', () => {
    const cmds = scriptCmds([{ name: 'a', keys: ['turnLeft'], tics: 7 }, { name: 'b', keys: ['forward', 'speed', 'fire'], tics: 1 }]);
    expect(cmds.map((step) => step.map(({ angleturn }) => angleturn))).toEqual([[320, 320, 320, 320, 320, 640, 640], [0]]);
    expect(cmds[1]).toEqual([{ forwardmove: 50, sidemove: 0, angleturn: 0, buttons: 1 }]);
  });
});

describeIfWad('freedoom2.wad', 'headlessDemo', (wadPath) => {
  it('plays the script, writes a PNG a step, and gets back to its snapshot', () => {
    const out = mkdtempSync(join(tmpdir(), 'headless-'));
    try {
      const text = headlessDemo(new Uint8Array(readFileSync(wadPath)).buffer, out);
      console.log(text);
      expect(readdirSync(out).sort()).toEqual(SCRIPT.map(({ name }, i) => `${i + 1}-${name}.png`));
      expect([...readFileSync(join(out, '1-start.png')).subarray(1, 4)]).toEqual([80, 78, 71]);
      expect(text).toMatch(/all-down .* 3\/92 kills/);
      expect(text).toMatch(/restored tic 41: the same picture/);
    } finally {
      rmSync(out, { recursive: true });
    }
  });
});
