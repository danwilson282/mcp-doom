import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { type Skill, SKILLS } from '../game/skill';
import { loadLevel } from '../map/Level';
import { Random } from '../math/random';
import { getSpriteFrame, initSprites } from '../render/sprites';
import { listMaps } from '../wad/namespaces';
import { Wad } from '../wad/Wad';
import { sprnames, states } from './info';
import { Mobj } from './Mobj';
import { MF_NOSECTOR } from './mobjFlags';
import { newWorld, spawnMapThings, type World } from './spawn';

describeIfWad('freedoom2.wad', 'spawning map things (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);
  const spawn = (map: string, skill: Skill): World => {
    const world = newWorld(loadLevel(wad, map), skill, new Random());
    spawnMapThings(world);
    return world;
  };

  it("every state's picture exists in the WAD", () => {
    const sprites = initSprites(wad, sprnames);
    const missing = states.filter(({ sprite, frame }) => {
      try {
        getSpriteFrame(sprites, sprite, frame);
        return false;
      } catch {
        return true;
      }
    });
    // VANILLA QUIRK: S_LIGHTDONE (a weapon state) names SHTG frame E, which no
    // WAD has. It lasts 0 tics, so it's never on screen.
    expect(missing.map((st) => st.name)).toEqual(['S_LIGHTDONE']);
  });

  it('every map spawns at every skill without an unknown thing type', () => {
    for (const map of listMaps(wad)) for (const skill of SKILLS) expect(() => spawn(map, skill)).not.toThrow();
  });

  it('MAP01 per skill: mobjs, kills and items; every mobj is in exactly one sector list (or MF_NOSECTOR)', () => {
    const rows = SKILLS.map((skill) => {
      const world = spawn('MAP01', skill);
      const mobjs = [...world.thinkers].filter((t) => t instanceof Mobj);
      let listed = 0;
      for (const sector of world.level.sectors) for (let mo = sector.thinglist; mo; mo = mo.snext) listed++;
      const unlisted = mobjs.filter((mo) => mo.flags & MF_NOSECTOR).length;
      return { skill: skill + 1, mobjs: mobjs.length, listed, unlisted, kills: world.totalkills, items: world.totalitems };
    });
    console.log(
      ['MAP01 skill  mobjs  in sector lists  kills  items']
        .concat(rows.map((r) => `      ${r.skill}  ${String(r.mobjs).padStart(5)}  ${String(r.listed).padStart(15)}  ${String(r.kills).padStart(5)}  ${String(r.items).padStart(5)}`))
        .join('\n'),
    );
    // MAP01's two teleport destinations are MF_NOSECTOR: in the thinker list, in no sector's.
    for (const r of rows) expect([r.listed, r.unlisted]).toEqual([r.mobjs - 2, 2]);
    // Skills 1–2 share the easy bit, 4–5 the hard bit.
    expect(rows[0]).toEqual({ ...rows[1], skill: 1 });
    expect(rows[3]).toEqual({ ...rows[4], skill: 4 });
    // Each count includes the player's body (Lesson 35b): 115/115/121/128/128 map things before.
    expect(rows.map((r) => [r.mobjs, r.kills, r.items])).toEqual([
      [116, 11, 32],
      [116, 11, 32],
      [122, 18, 32],
      [129, 28, 32],
      [129, 28, 32],
    ]);
  });
});
