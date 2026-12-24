import { describe, expect, it } from '@jest/globals';
import { specLevels } from '../../test/helpers/specLevels';
import { TWO_ROOM_MAP } from '../../test/helpers/twoRoomMap';
import { emptyTicCmd, Game, sk_baby, sk_easy, sk_hard, sk_medium, sk_nightmare, SKILLS } from '../core/game';
import { am_cell, am_clip, am_misl, am_noammo, am_shell, maxammo, weaponinfo, wp_bfg, wp_chaingun, wp_fist, wp_pistol, wp_plasma, wp_shotgun, wp_supershotgun } from '../core/sim';
import { applyLoadout, type Loadout, loadoutFor, loadoutLine } from './loadout';

const MAPS = [...Array.from({ length: 32 }, (_, i) => `MAP${String(i + 1).padStart(2, '0')}`), ...[1, 2, 3, 4].flatMap((e) => Array.from({ length: 9 }, (_, i) => `E${e}M${i + 1}`))];

describe('loadoutFor: the rule', () => {
  it('the first map is the original’s own start: a pistol and 50 bullets', () => {
    expect(loadoutFor('MAP01', sk_medium)).toEqual({ weapons: [wp_fist, wp_pistol], ready: wp_pistol, ammo: [50, 0, 0, 0], armor: { type: 0, points: 0 } });
    expect(loadoutFor('E1M1', sk_medium)).toEqual(loadoutFor('MAP01', sk_medium));
  });

  it('later maps never start with fewer weapons, or less ammo', () => {
    for (let n = 2; n <= 30; n++) {
      const [before, now] = [n - 1, n].map((m) => loadoutFor(MAPS[m - 1]!, sk_medium)) as [Loadout, Loadout];
      expect(now.weapons).toEqual(expect.arrayContaining([...before.weapons]));
      now.ammo.forEach((count, i) => expect(count).toBeGreaterThanOrEqual(before.ammo[i]!));
    }
    expect(loadoutFor('MAP30', sk_medium).weapons).toContain(wp_bfg);
  });

  it('skill changes the ammo and nothing else: most on the easiest and the hardest, as the game’s own pickups do', () => {
    const at = SKILLS.map((skill) => loadoutFor('MAP05', skill));
    const shells = at.map(({ ammo }) => ammo[am_shell]);
    expect(shells[sk_baby]).toBeGreaterThan(shells[sk_easy]!);
    expect(shells[sk_easy]).toBeGreaterThan(shells[sk_medium]!);
    expect(shells[sk_medium]).toBeGreaterThan(shells[sk_hard]!);
    expect(shells[sk_nightmare]).toBe(shells[sk_baby]);
    for (const loadout of at) expect({ ...loadout, ammo: null }).toEqual({ ...at[0], ammo: null });
  });

  it('a secret map counts as the one it comes back to', () => {
    expect(loadoutFor('MAP31', sk_medium)).toEqual(loadoutFor('MAP16', sk_medium));
    expect(loadoutFor('E1M9', sk_medium)).toEqual(loadoutFor('E1M4', sk_medium));
  });

  it('an episode is a whole game in 8 maps, without guns its game doesn’t have', () => {
    expect(loadoutFor('E2M8', sk_medium).weapons).toContain(wp_plasma);
    for (const map of MAPS.filter((name) => name.startsWith('E'))) {
      const { weapons, ammo } = loadoutFor(map, sk_medium);
      expect(weapons).not.toContain(wp_supershotgun); // Doom II's
      if (!map.startsWith('E1')) continue;
      expect(weapons).not.toContain(wp_plasma); // not in the shareware WAD
      expect(weapons).not.toContain(wp_bfg);
      expect(ammo[am_cell]).toBe(0);
    }
  });

  it('every map at every skill: whole numbers a player can carry, and a gun in hand that can fire', () => {
    for (const map of [...MAPS, 'START']) {
      for (const skill of SKILLS) {
        const { weapons, ready, ammo } = loadoutFor(map, skill);
        ammo.forEach((n, i) => {
          expect(Number.isInteger(n) && n >= 0 && n <= maxammo[i]!).toBe(true);
        });
        expect(weapons).toContain(wp_fist);
        expect(weapons).toContain(ready);
        const kind = weaponinfo[ready]!.ammo;
        expect(kind === am_noammo || ammo[kind]! >= 2).toBe(true);
      }
    }
  });

  it('an override replaces what it names, for its map only, at any skill', () => {
    const overrides = { MAP07: { ammo: [0, 0, 0, 7], ready: wp_fist } } as const;
    for (const skill of SKILLS) {
      expect(loadoutFor('MAP07', skill, overrides)).toEqual({ ...loadoutFor('MAP07', skill, {}), ammo: [0, 0, 0, 7], ready: wp_fist });
      expect(loadoutFor('MAP08', skill, overrides)).toEqual(loadoutFor('MAP08', skill, {}));
    }
  });

  it('prints the table', () => {
    const lines = ['MAP01', 'MAP03', 'MAP07', 'MAP14', 'MAP30', 'MAP31', 'E1M8', 'E3M8'].flatMap((map) => SKILLS.map((skill) => `${map.padEnd(6)} skill ${skill + 1}  ${loadoutLine(loadoutFor(map, skill))}`));
    console.log(lines.join('\n'));
    expect(lines[2]).toBe('MAP01  skill 3  fist, pistol*  bullets 50');
  });
});

describe('applyLoadout', () => {
  const KIT: Loadout = { weapons: [wp_shotgun, wp_chaingun], ready: wp_shotgun, ammo: [120, 30, 0, 5], armor: { type: 2, points: 150 } };
  const newGame = (): Game => {
    const game = new Game();
    game.levels = specLevels({ MAP01: TWO_ROOM_MAP });
    game.initNew(sk_medium, 'MAP01');
    return game;
  };

  it('is exactly what the player has: not added to the usual start, except the fist', () => {
    const game = newGame();
    applyLoadout(game, KIT);
    const { ammo, weaponowned, armortype, armorpoints, readyweapon, health } = game.player!;
    expect(weaponowned.flatMap((owned, w) => (owned ? [w] : []))).toEqual([wp_fist, wp_shotgun, wp_chaingun]);
    expect([ammo[am_clip], ammo[am_shell], ammo[am_cell], ammo[am_misl]]).toEqual([120, 30, 0, 5]);
    expect({ armortype, armorpoints, readyweapon, health }).toEqual({ armortype: 2, armorpoints: 150, readyweapon: wp_shotgun, health: 100 });
  });

  it('no pickup flash or message, no grin, and the gun comes straight up', () => {
    const game = newGame();
    applyLoadout(game, KIT);
    const plain = newGame();
    for (let i = 0; i < 40; i++) {
      game.tick(emptyTicCmd());
      plain.tick(emptyTicCmd());
      expect(game.player).toMatchObject({ bonuscount: 0, message: null, readyweapon: wp_shotgun });
      expect(game.statusbar.faceindex).toBe(plain.statusbar.faceindex);
    }
    expect(game.player!.psprites[0]!.state).toBe(weaponinfo[wp_shotgun]!.readystate);
  });

  it('copies: playing doesn’t use up the loadout itself', () => {
    const game = newGame();
    applyLoadout(game, KIT);
    game.player!.ammo[am_shell] = 0;
    expect(KIT.ammo[am_shell]).toBe(30);
  });

  it('only before the first tic', () => {
    const game = newGame();
    game.tick(emptyTicCmd());
    expect(() => applyLoadout(game, KIT)).toThrow(/first tic/);
  });

  it('turns away one that makes no sense', () => {
    expect(() => applyLoadout(newGame(), { ...KIT, ready: wp_bfg })).toThrow(/ready/);
    expect(() => applyLoadout(newGame(), { ...KIT, ammo: [201, 0, 0, 0] })).toThrow(/ammo/);
    expect(() => applyLoadout(newGame(), { ...KIT, ammo: [1.5, 0, 0, 0] })).toThrow(/ammo/);
  });
});
