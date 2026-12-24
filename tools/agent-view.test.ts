import { describe, expect, it } from '@jest/globals';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeIfWad } from '../test/helpers/describeIfWad';
import { Session } from '../src/platform/node/Session';
import { agentView, drawRays, RAY_COLORS } from './agent-view';

describeIfWad('freedoom2.wad', 'agent-view', (wadPath) => {
  const wad = new Uint8Array(readFileSync(wadPath)).buffer;

  it('writes the picture and the map, and returns the text', () => {
    const folder = mkdtempSync(join(tmpdir(), 'agent-view-'));
    try {
      const text = agentView(wad, 'MAP05', folder);
      expect(text).toMatch(/^health 100[^]*\nROOM\nceiling 128 up\n[^]*door 110-120/);
      for (const name of ['MAP05.png', 'MAP05-rays.png']) expect(readFileSync(join(folder, name)).subarray(1, 4).toString()).toBe('PNG');
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  describe('drawRays', () => {
    it('draws what stops each ray in its colour, and changes nothing', () => {
      const session = new Session({ wad, map: 'MAP05' });
      const before = session.hash();
      const { pixels } = drawRays(session);
      expect(pixels).toContain(RAY_COLORS.wall);
      expect(pixels).toContain(RAY_COLORS.door);
      expect(pixels).not.toContain(RAY_COLORS.ledge);
      expect(session.hash()).toBe(before);
    });
  });
});
