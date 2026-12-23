import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { loadLevel } from '../map/Level';
import { FRACUNIT, toFixed } from '../math/fixed';
import { Random } from '../math/random';
import { flyingSpeed, stateTics } from '../sim/fast';
import { mobjinfo, mobjType, stateNum } from '../sim/info';
import { damageMobj, giveAmmo } from '../sim/interaction';
import { am_clip } from '../sim/items';
import { countMapThings, newWorld, ONFLOORZ, spawnMapThings, spawnMobj } from '../sim/spawn';
import { Wad } from '../wad/Wad';
import { MTF_EASY, MTF_HARD, MTF_NORMAL } from '../map/loadThings';
import { sk_baby, sk_easy, sk_hard, sk_medium, sk_nightmare, SKILLS } from './skill';

describe('skill_t (doomdef.h)', () => {
  it("keeps vanilla's numbers, easiest first", () => {
    expect([sk_baby, sk_easy, sk_medium, sk_hard, sk_nightmare]).toEqual([0, 1, 2, 3, 4]);
    expect(SKILLS).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('what each skill changes', () => {
  /** A room with one zombie for the easy skills, two more on medium and three more on hard. */
  const things = [
    { x: 40, y: 64, type: 1, options: 7 },
    ...[MTF_EASY, MTF_NORMAL, MTF_NORMAL, MTF_HARD, MTF_HARD, MTF_HARD].map((options, i) => ({ x: 200, y: 20 + 10 * i, type: 3004, options })),
  ];

  it('in one table (printed)', () => {
    const rows = SKILLS.map((skill) => {
      const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, things }))), 'MAP01');
      const { kills: monsters } = countMapThings(level.things, skill);
      const world = newWorld(level, skill, new Random());
      spawnMapThings(world);
      const player = world.players[0]!;
      const imp = spawnMobj(world, toFixed(200), toFixed(64), ONFLOORZ, mobjinfo[mobjType('MT_TROOP')]!);
      damageMobj(world, player.mo, 20);
      giveAmmo(world, player, am_clip, 1);
      return {
        monsters,
        damage: 100 - player.health,
        clip: player.ammo[am_clip]! - 50,
        reaction: imp.reactiontime,
        demonStep: stateTics(world, stateNum('S_SARG_RUN1')),
        fireball: flyingSpeed(world, mobjinfo[mobjType('MT_TROOPSHOT')]!) / FRACUNIT,
      };
    });
    console.log(['skill  monsters  a 20 hit  a clip  reaction  demon step  fireball', ...rows.map((r, i) => `  ${i + 1}  ${[r.monsters, r.damage, r.clip, r.reaction, r.demonStep, r.fireball].map((v) => String(v).padStart(9)).join('')}`)].join('\n'));
    expect(rows).toEqual([
      { monsters: 1, damage: 10, clip: 20, reaction: 8, demonStep: 2, fireball: 10 },
      { monsters: 1, damage: 20, clip: 10, reaction: 8, demonStep: 2, fireball: 10 },
      { monsters: 2, damage: 20, clip: 10, reaction: 8, demonStep: 2, fireball: 10 },
      { monsters: 3, damage: 20, clip: 10, reaction: 8, demonStep: 2, fireball: 10 },
      { monsters: 3, damage: 20, clip: 20, reaction: 0, demonStep: 1, fireball: 20 },
    ]);
  });
});
