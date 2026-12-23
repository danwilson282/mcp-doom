import { describe, expect, it } from '@jest/globals';
import { solidPatchLump } from '../../../test/helpers/patchBuilder';
import { corridor } from '../../../test/helpers/rowMap';
import { playerAt, thingAt } from '../../../test/helpers/thingAt';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { ANG90 } from '../math/angle';
import { Framebuffer } from '../render/Framebuffer';
import { it_blueskull, it_redcard, pw_invulnerability, wp_chaingun, wp_fist, wp_pistol, wp_shotgun, wp_supershotgun } from '../sim/items';
import { CF_GODMODE, type Player } from '../sim/player';
import { Wad } from '../wad/Wad';
import { drawNum, FACE_LUMPS, loadStatusBar, painOffset, StatusBar } from './statusbar';

const digits = (name: string, w: number, h: number, color: number) =>
  Array.from({ length: 10 }, (_, d) => ({ name: `${name}${d}`, data: solidPatchLump(w, h, color + d) }));
/** Every picture a solid block: big digits 10–19, small 20–29, grey 32–37, keys 40–45, faces 100–141. */
const gfx = loadStatusBar(
  Wad.fromBuffer(
    buildWad([
      { name: 'STBAR', data: solidPatchLump(320, 32, 1) },
      { name: 'STARMS', data: solidPatchLump(38, 32, 2) },
      { name: 'STTPRCNT', data: solidPatchLump(13, 16, 3) },
      ...digits('STTNUM', 13, 16, 10),
      ...digits('STYSNUM', 4, 6, 20),
      ...[2, 3, 4, 5, 6, 7].map((d) => ({ name: `STGNUM${d}`, data: solidPatchLump(4, 6, 30 + d) })),
      ...[0, 1, 2, 3, 4, 5].map((k) => ({ name: `STKEYS${k}`, data: solidPatchLump(7, 5, 40 + k) })),
      ...FACE_LUMPS.map((name, i) => ({ name, data: solidPatchLump(24, 29, 100 + i) })),
    ]),
  ),
);

const freshPlayer = (): Player => playerAt(corridor([{}, {}, {}]), 96, 64);
const MRANDOM = 0; // always glance the same way

describe('drawNum (STlib_drawNum)', () => {
  const drawn = (num: number): number[] => {
    const fb = new Framebuffer();
    drawNum(fb, 44, 171, gfx.tallnum, num);
    return [5, 18, 31, 44].map((x) => fb.getPixel(x, 171)); // the hundreds, tens, ones, and just past the end
  };
  it('ends at x, however long it is; 0 is one digit; only the last three digits fit', () => {
    expect(drawn(7)).toEqual([0, 0, 17, 0]);
    expect(drawn(42)).toEqual([0, 14, 12, 0]);
    expect(drawn(100)).toEqual([11, 10, 10, 0]);
    expect(drawn(0)).toEqual([0, 0, 10, 0]);
    expect(drawn(1234)).toEqual([12, 13, 14, 0]);
  });
});

describe('StatusBar#drawer (ST_Drawer)', () => {
  function draw(change: (p: Player) => void): Framebuffer {
    const player = freshPlayer();
    change(player);
    const fb = new Framebuffer();
    new StatusBar().drawer(fb, gfx, player);
    return fb;
  }
  it('fills rows 168 to 199, with the big numbers for the ammo in hand, health and armour', () => {
    const fb = draw((p) => Object.assign(p, { health: 87, armorpoints: 5 }));
    expect([fb.getPixel(0, 167), fb.getPixel(0, 168), fb.getPixel(319, 199)]).toEqual([0, 1, 1]);
    expect([18, 31].map((x) => fb.getPixel(x, 171))).toEqual([15, 10]); // 50 bullets
    expect([51, 64, 77, 90].map((x) => fb.getPixel(x, 171))).toEqual([1, 18, 17, 3]); // 87%
    expect([195, 208, 221].map((x) => fb.getPixel(x, 171))).toEqual([1, 15, 3]); // 5%
  });

  it('shows the number for the weapon in hand, and none for the fist', () => {
    expect(draw((p) => Object.assign(p, { readyweapon: wp_shotgun, ammo: [50, 8, 0, 0] })).getPixel(31, 171)).toBe(18);
    expect(draw((p) => (p.readyweapon = wp_fist)).getPixel(31, 171)).toBe(1);
  });

  it('lights the numbers of the weapons owned: 2 to 7 are pistol to BFG', () => {
    const arms = (change: (p: Player) => void) => {
      const fb = draw(change);
      return [[111, 172], [123, 172], [135, 172], [111, 182], [123, 182], [135, 182]].map(([x, y]) => fb.getPixel(x!, y!));
    };
    expect(arms(() => {})).toEqual([22, 33, 34, 35, 36, 37]); // 2 lit, 3–7 grey
    expect(arms((p) => (p.weaponowned[wp_chaingun] = true))).toEqual([22, 33, 24, 35, 36, 37]);
    // VANILLA QUIRK: the super shotgun is on key 3 too, but doesn't light it.
    expect(arms((p) => (p.weaponowned[wp_supershotgun] = true))).toEqual([22, 33, 34, 35, 36, 37]);
  });

  it('a key box per colour, the skull instead of the card', () => {
    const fb = draw((p) => (p.cards[it_redcard] = p.cards[0] = p.cards[it_blueskull] = true));
    expect([171, 181, 191].map((y) => fb.getPixel(239, y))).toEqual([43, 1, 42]);
  });

  it('small numbers for each ammo and its limit: bullets, shells, rockets, cells from the top', () => {
    const fb = draw((p) => Object.assign(p, { ammo: [1, 2, 3, 4], maxammo: [5, 6, 7, 8] }));
    expect([173, 179, 185, 191].map((y) => fb.getPixel(287, y))).toEqual([21, 22, 24, 23]);
    expect([173, 179, 185, 191].map((y) => fb.getPixel(313, y))).toEqual([25, 26, 28, 27]);
  });
});

describe('painOffset (ST_calcPainOffset)', () => {
  it('a set of eight faces for each fifth of your health, over 100 counting as 100', () => {
    expect([200, 100, 80, 79, 60, 59, 40, 39, 20, 19, 1].map((h) => painOffset(h) / 8)).toEqual([0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
});

describe('StatusBar#ticker: the face (ST_updateFaceWidget)', () => {
  function setup() {
    const player = freshPlayer();
    player.mo.angle = ANG90; // facing north
    const bar = new StatusBar();
    bar.start(player);
    const tic = (n = 1, random = MRANDOM): string => {
      for (let i = 0; i < n; i++) bar.ticker(player, random);
      return FACE_LUMPS[bar.faceindex]!;
    };
    return { player, bar, tic };
  }
  /** Hurt a little by something `dx`, `dy` away; the health drops as it does in `damageMobj`. */
  function hurt(player: Player, dx: number, dy: number, damage = 5): void {
    player.attacker = thingAt(player.mo.level, 96 + dx, 64 + dy);
    player.damagecount = damage;
    player.health -= damage;
  }

  it('glances ahead, right or left by the dice, a new look every 17 tics', () => {
    const { tic } = setup();
    expect([tic(1, 0), tic(16, 1), tic(1, 1), tic(17, 2)]).toEqual(['STFST00', 'STFST00', 'STFST01', 'STFST02']);
  });

  it('looks towards whoever hurt you, for a second', () => {
    const faces = ([[0, 40], [40, 0], [-40, 0]] as const).map(([dx, dy]) => {
      const { player, tic } = setup();
      tic();
      hurt(player, dx, dy);
      const face = tic();
      player.damagecount = 0;
      expect([tic(34), tic()]).toEqual([face, 'STFST00']);
      return face;
    });
    expect(faces).toEqual(['STFKILL0', 'STFTR00', 'STFTL00']); // ahead: rage; east: right; west: left
  });

  it('VANILLA QUIRK: facing east, someone just right of ahead gets a turn, not rage', () => {
    const faces = [10, -10].map((dy) => {
      const { player, tic } = setup();
      player.mo.angle = 0;
      tic();
      hurt(player, 40, dy);
      return tic();
    });
    expect(faces).toEqual(['STFKILL0', 'STFTR00']);
  });

  it('grits its teeth at slime, which is nobody’s fault but yours', () => {
    const { player, tic } = setup();
    tic();
    Object.assign(player, { damagecount: 5, health: 70 });
    expect(tic()).toBe('STFKILL1');
  });

  it('VANILLA QUIRK: the “ouch” face needs you to gain over 20 health while hurt, not lose it', () => {
    const { player, tic } = setup();
    tic();
    hurt(player, 0, 40, 50);
    expect(tic()).toBe('STFKILL2');
    player.health += 25; // a medikit, with the screen still red
    expect(tic()).toBe('STFOUCH1');
  });

  it('grins for 2 seconds at a new weapon, once something has been picked up', () => {
    const { player, tic } = setup();
    player.weaponowned[wp_shotgun] = true;
    expect(tic()).toBe('STFST00'); // no pickup flash: nothing to grin at
    player.bonuscount = 6;
    expect(tic()).toBe('STFEVL0');
    player.bonuscount = 0;
    expect([tic(69), tic()]).toEqual(['STFEVL0', 'STFST00']);
    player.bonuscount = 6; // the same weapons again: no grin
    expect(tic()).toBe('STFST00');
  });

  it('a grin can’t be interrupted by a hit, but death takes over from anything', () => {
    const { player, tic } = setup();
    player.weaponowned[wp_shotgun] = true;
    player.bonuscount = 6;
    tic();
    hurt(player, 40, 0);
    expect(tic()).toBe('STFEVL0');
    player.health = 0;
    expect(tic()).toBe('STFDEAD0');
    expect(tic(100)).toBe('STFDEAD0');
  });

  it('grits its teeth after 2 seconds of holding fire, until you let go', () => {
    const { player, tic } = setup();
    player.attackdown = true;
    expect([tic(70), tic(), tic(50)]).toEqual(['STFST00', 'STFKILL0', 'STFKILL0']);
    player.attackdown = false;
    expect(tic()).toBe('STFST00');
  });

  it('has glowing eyes in god mode or invulnerable', () => {
    for (const change of [(p: Player) => (p.cheats |= CF_GODMODE), (p: Player) => (p.powers[pw_invulnerability] = 100)]) {
      const { player, tic } = setup();
      change(player);
      expect(tic()).toBe('STFGOD0');
    }
  });

  it('starting a level with the weapons you carried isn’t new: no grin', () => {
    const { player, bar, tic } = setup();
    player.weaponowned[wp_shotgun] = true;
    bar.start(player);
    player.bonuscount = 6;
    expect(tic()).toBe('STFST00');
    expect(player.readyweapon).toBe(wp_pistol);
  });
});
