import { describe, expect, it } from '@jest/globals';
import { fetchHosted, listHosted } from './hostedWads';

/** A site with these files. Anything else gets its front page, as on some hosts, or a 404. */
const site = (files: Readonly<Record<string, string>>, missing = new Response('no', { status: 404 })) => async (path: string): Promise<Response> => (files[path] === undefined ? missing : new Response(files[path]));

describe('listHosted', () => {
  it('what the site offers', async () => {
    expect(await listHosted(site({ 'wads/index.json': '[{"name":"DOOM1.WAD","size":4196020}]' }))).toEqual([{ name: 'DOOM1.WAD', size: 4196020 }]);
  });

  it('nothing, if there’s no list: the user can still bring their own', async () => {
    expect(await listHosted(site({}))).toEqual([]);
    expect(await listHosted(site({}, new Response('<!doctype html>')))).toEqual([]);
    expect(await listHosted(site({ 'wads/index.json': '{"name":1}' }))).toEqual([]);
    expect(await listHosted(() => Promise.reject(new TypeError('offline')))).toEqual([]);
  });
});

describe('fetchHosted', () => {
  it('the file, whatever its name', async () => {
    const { name, bytes } = await fetchHosted('my #1.wad', site({ 'wads/my%20%231.wad': 'IWAD' }));
    expect(name).toBe('my #1.wad');
    expect(new TextDecoder().decode(bytes)).toBe('IWAD');
  });

  it('says so if it isn’t there', async () => {
    await expect(fetchHosted('x.wad', site({}))).rejects.toThrow(/404/);
  });
});
