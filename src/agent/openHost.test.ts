import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../test/helpers/describeIfWad';
import { sk_hard } from '../core/game';
import { openHost } from './openHost';
import { MemoryRunStore } from './runStore';

describeIfWad('freedoom2.wad', 'openHost', (wadPath) => {
  const wad = new Uint8Array(readFileSync(wadPath)).buffer;

  it('sets out a game, and keeps it as it’s played', async () => {
    const store = new MemoryRunStore();
    const host = openHost({ wad, store });
    await host.start('MAP01', sk_hard);
    await host.play('forward 20');
    const [id] = await store.list();
    expect((await store.load(id!)).info).toMatchObject({ map: 'MAP01', skill: sk_hard });
    expect(await store.recordings(id!)).toEqual([1]);
  });

  it('a journal that can’t be saved doesn’t stop the game', async () => {
    const store = new MemoryRunStore();
    const troubles: string[] = [];
    const host = openHost({ wad, store, onTrouble: (message) => troubles.push(message) });
    await host.start('MAP01', sk_hard);
    store.append = () => Promise.reject(new Error('disk full'));
    expect((await host.play('wait 5')).tics).toBe(5);
    expect(troubles).toEqual([expect.stringMatching(/disk full/)]);
  });

  it('no such map is an error that says which there are', async () => {
    await expect(openHost({ wad, store: new MemoryRunStore() }).start('E1M1', sk_hard)).rejects.toThrow(/no E1M1; it has MAP01/);
  });
});
