import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { playerAt } from '../../../test/helpers/thingAt';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { sk_medium } from '../game/skill';
import { loadLevel } from '../map/Level';
import { FINEANGLES, FINEMASK } from '../math/angle';
import { FixedMul, FRACUNIT } from '../math/fixed';
import { Random } from '../math/random';
import { finecosine, finesine } from '../math/tables';
import { Wad } from '../wad/Wad';
import { S_NULL, sprnames, states } from './info';
import { pw_invisibility, wp_nochange, wp_pistol, wp_shotgun } from './items';
import { type Player, MAXBOB } from './player';
import { movePsprites, NUMPSPRITES, playerSpritesView, ps_flash, ps_weapon, setPsprite, setupPsprites, WEAPONBOTTOM, WEAPONTOP, type WeaponWorld } from './pspr';
import { newWorld } from './spawn';

const twoRooms = () => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');
/** A fresh player (pistol in hand, nothing on screen yet) in the two-room fixture. */
const fresh = (): Player => playerAt(twoRooms(), 64, 64);
/** The world the weapon actions see, at `leveltime` (the bob's clock). Nothing here fires, so the level is a spare. */
/** A fresh world on the two-room map at `leveltime`. */
const at = (leveltime: number): WeaponWorld => Object.assign(newWorld(twoRooms(), sk_medium, new Random()), { leveltime });
const stateName = (p: Player, position: number): string => states[p.psprites[position]!.state]!.name;

/** Runs `n` tics of psprites, at leveltime 0 (no bob: the player is still anyway). */
function run(p: Player, n: number): void {
  for (let i = 0; i < n; i++) movePsprites(at(0), p);
}

describe('a player’s two psprites (pspdef_t)', () => {
  it('a new player has a weapon layer and a flash layer, both off until spawning brings the weapon up', () => {
    const p = fresh();
    expect(NUMPSPRITES).toBe(2);
    expect([ps_weapon, ps_flash]).toEqual([0, 1]);
    expect(p.psprites.map((psp) => psp.state)).toEqual([S_NULL, S_NULL]);
  });
});

describe('setupPsprites / bringUpWeapon: the weapon comes up from below', () => {
  it('starts the ready weapon at WEAPONBOTTOM in its up state, and raises it 6 at once (A_Raise runs on entry)', () => {
    const p = fresh();
    setupPsprites(at(0), p);
    expect(stateName(p, ps_weapon)).toBe('S_PISTOLUP');
    expect(p.psprites[ps_weapon]!.sy).toBe(WEAPONBOTTOM - 6 * FRACUNIT);
    expect(p.psprites[ps_flash]!.state).toBe(S_NULL);
    expect([p.readyweapon, p.pendingweapon]).toEqual([wp_pistol, wp_nochange]);
    // The picture is copied onto the psprite for the renderer, as a mobj's is: PISG frame A.
    expect([sprnames[p.psprites[ps_weapon]!.sprite], p.psprites[ps_weapon]!.frame]).toEqual(['PISG', 0]);
  });

  it('rises 6 units a tic and is ready on the 15th tic, at WEAPONTOP (32 units)', () => {
    const p = fresh();
    setupPsprites(at(0), p);
    run(p, 14);
    expect(stateName(p, ps_weapon)).toBe('S_PISTOLUP');
    expect(p.psprites[ps_weapon]!.sy).toBe(38 * FRACUNIT);
    run(p, 1);
    expect(stateName(p, ps_weapon)).toBe('S_PISTOL');
    expect(p.psprites[ps_weapon]!.sy).toBe(WEAPONTOP);
    expect(p.psprites[ps_weapon]!.sx).toBe(FRACUNIT); // at rest: centred
  });
});

describe('switching: A_WeaponReady → A_Lower → bringUpWeapon → A_Raise', () => {
  it('a pending weapon lowers the old one off the screen, swaps, and raises the new one: 31 tics in all', () => {
    const p = fresh();
    setupPsprites(at(0), p);
    run(p, 15);
    p.pendingweapon = wp_shotgun;
    const trail: string[] = [];
    for (let t = 1; t <= 31; t++) {
      run(p, 1);
      trail.push(`${t}:${stateName(p, ps_weapon)}`);
    }
    // The ready state sees the change on the next tic and starts lowering at once.
    expect(trail[0]).toBe('1:S_PISTOLDOWN');
    expect(trail[14]).toBe('15:S_PISTOLDOWN');
    // At the bottom (128) the shotgun becomes the ready weapon and starts up, 6 raised already.
    expect(trail[15]).toBe('16:S_SGUNUP');
    expect(p.readyweapon).toBe(wp_shotgun);
    expect(p.pendingweapon).toBe(wp_nochange);
    expect(trail[29]).toBe('30:S_SGUNUP');
    expect(trail[30]).toBe('31:S_SGUN');
  });

  it('with no health the weapon goes down and is put away for good (S_NULL)', () => {
    const p = fresh();
    setupPsprites(at(0), p);
    run(p, 15);
    p.health = 0;
    run(p, 16);
    expect(p.psprites[ps_weapon]!.state).toBe(S_NULL);
    expect(p.readyweapon).toBe(wp_pistol); // nothing was switched to
  });
});

describe('the weapon bob (A_WeaponReady)', () => {
  it('swings the gun by the player’s bob along a cosine across and a half-sine down, at 128 fine angles a tic', () => {
    const p = fresh();
    setupPsprites(at(0), p);
    run(p, 15);
    p.bob = MAXBOB;
    const psp = p.psprites[ps_weapon]!;
    for (const leveltime of [0, 8, 16, 40]) {
      setPsprite(at(leveltime), p, ps_weapon, psp.state); // re-enter the ready state at this time
      const angle = (128 * leveltime) & FINEMASK;
      expect(psp.sx).toBe(FRACUNIT + FixedMul(MAXBOB, finecosine[angle]!));
      expect(psp.sy).toBe(WEAPONTOP + FixedMul(MAXBOB, finesine[angle & (FINEANGLES / 2 - 1)]!));
      // The half-sine is never negative: the gun dips below WEAPONTOP but never rises above it.
      expect(psp.sy).toBeGreaterThanOrEqual(WEAPONTOP);
    }
    // At leveltime 16 (a quarter turn) the gun is at the middle of its swing and the bottom of its dip.
    setPsprite(at(16), p, ps_weapon, psp.state);
    expect(Math.abs(psp.sx - FRACUNIT)).toBeLessThan(FRACUNIT / 64);
    expect(psp.sy).toBe(WEAPONTOP + FixedMul(MAXBOB, finesine[2048]!));
  });

  it('the flash layer follows the weapon layer: movePsprites copies its position over every tic', () => {
    const p = fresh();
    setupPsprites(at(0), p);
    run(p, 3);
    expect([p.psprites[ps_flash]!.sx, p.psprites[ps_flash]!.sy]).toEqual([p.psprites[ps_weapon]!.sx, p.psprites[ps_weapon]!.sy]);
  });
});

describe('playerSpritesView: what the renderer reads of the player', () => {
  it('is the two psprites, the light of the sector the body stands in, and the invisibility count', () => {
    const p = fresh();
    setupPsprites(at(0), p);
    p.powers[pw_invisibility] = 77;
    const view = playerSpritesView(p);
    expect(view.psprites).toBe(p.psprites);
    expect(view.lightlevel).toBe(p.mo.subsector.sector.lightlevel);
    expect(view.invisibility).toBe(77);
  });
});
