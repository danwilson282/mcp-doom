import { describe, expect, it } from '@jest/globals';
import { mapLumps } from '../../../../test/helpers/mapBuilder';
import { rowMap } from '../../../../test/helpers/rowMap';
import { buildWad } from '../../../../test/helpers/wadBuilder';
import { sk_medium } from '../../game/skill';
import { loadLevel } from '../../map/Level';
import type { Sector } from '../../map/types';
import { Random } from '../../math/random';
import { Wad } from '../../wad/Wad';
import { newWorld, type World } from '../spawn';
import {
  evLightTurnOn,
  evStartLightStrobing,
  evTurnTagLightsOff,
  FASTDARK,
  FireFlicker,
  Glow,
  GLOWSPEED,
  LightFlash,
  SLOWDARK,
  spawnFireFlicker,
  spawnGlowingLight,
  spawnLightFlash,
  spawnStrobeFlash,
  Strobe,
  STROBEBRIGHT,
} from './lights';

/** Rooms in a row (floor 0, ceiling 128) with these light levels. Nothing spawned. */
function litWorld(...lights: number[]): World {
  const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', rowMap(lights.map((light) => ({ floor: 0, ceiling: 128, light })))))), 'MAP01');
  return newWorld(level, sk_medium, new Random());
}

/** Runs `tics` tics of the world's thinkers, noting each sector's light after each. */
function lightsPerTic(world: World, sectors: readonly Sector[], tics: number): number[][] {
  const rows: number[][] = [];
  for (let tic = 0; tic < tics; tic++) {
    world.thinkers.run();
    rows.push(sectors.map((s) => s.lightlevel));
  }
  return rows;
}

/** Prints a light-per-tic table: one row per tic, one column per sector. */
function printTable(title: string, names: readonly string[], rows: readonly number[][]): void {
  const header = `tic  ${names.map((n) => n.padStart(6)).join('')}`;
  const body = rows.map((r, i) => `${String(i + 1).padStart(3)}  ${r.map((v) => String(v).padStart(6)).join('')}`);
  console.log(`${title}\n${header}\n${body.join('\n')}`);
}

/** Collapses a per-tic light list into runs: "96×15 200×5 …". */
function runs(levels: readonly number[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < levels.length) {
    let j = i;
    while (j < levels.length && levels[j] === levels[i]) j++;
    out.push(`${levels[i]}×${j - i}`);
    i = j;
  }
  return out.join(' ');
}

describe('spawnStrobeFlash (P_SpawnStrobeFlash) and the strobe (T_StrobeFlash)', () => {
  it('flashes between its own light and the darkest neighbour’s: dark for darktime, bright for 5', () => {
    const world = litWorld(96, 200, 160);
    const sec = world.level.sectors[1]!;
    spawnStrobeFlash(world, sec, FASTDARK, true);
    const [strobe, ...more] = [...world.thinkers];
    expect(more).toEqual([]);
    expect(strobe).toBeInstanceOf(Strobe);
    expect(strobe).toMatchObject({ sector: sec, maxlight: 200, minlight: 96, darktime: FASTDARK, brighttime: STROBEBRIGHT, count: 1 });
    // In sync: the first tic goes dark.
    const levels = lightsPerTic(world, [sec], 45).map(([l]) => l!);
    expect(runs(levels)).toBe('96×15 200×5 96×15 200×5 96×5');
  });

  it('slow strobes stay dark for 35 tics', () => {
    const world = litWorld(96, 200, 160);
    const sec = world.level.sectors[1]!;
    spawnStrobeFlash(world, sec, SLOWDARK, true);
    expect(runs(lightsPerTic(world, [sec], 80).map(([l]) => l!))).toBe('96×35 200×5 96×35 200×5');
  });

  it('in sync, every strobe flashes together; out of sync, each waits 1–8 tics by P_Random first', () => {
    const world = litWorld(0, 200, 0, 200, 0, 200, 0, 200, 0);
    const [a, b, c, d] = [1, 3, 5, 7].map((i) => world.level.sectors[i]!);
    spawnStrobeFlash(world, a!, FASTDARK, true);
    spawnStrobeFlash(world, b!, FASTDARK, true);
    spawnStrobeFlash(world, c!, FASTDARK, false); // P_Random 8:   (8 & 7) + 1 = 1
    spawnStrobeFlash(world, d!, FASTDARK, false); // P_Random 109: (109 & 7) + 1 = 6
    const rows = lightsPerTic(world, [a!, b!, c!, d!], 30);
    printTable('Strobes, FASTDARK: a and b in sync, c and d not (fresh RNG)', ['a', 'b', 'c', 'd'], rows);
    const col = (k: number) => runs(rows.map((r) => r[k]!));
    expect(col(0)).toBe('0×15 200×5 0×10');
    expect(col(1)).toBe(col(0));
    expect(col(2)).toBe(col(0)); // waited 1, by the luck of the roll
    expect(col(3)).toBe('200×5 0×15 200×5 0×5'); // waited 6
  });

  it('clears the sector’s special: nothing special about it during gameplay', () => {
    const world = litWorld(96, 200, 160);
    const sec = world.level.sectors[1]!;
    sec.special = 12;
    spawnStrobeFlash(world, sec, SLOWDARK, true);
    expect(sec.special).toBe(0);
  });

  it('VANILLA QUIRK: with no darker neighbour it strobes down to black (0)', () => {
    const world = litWorld(255, 200, 200);
    const sec = world.level.sectors[1]!;
    spawnStrobeFlash(world, sec, FASTDARK, true);
    expect(world.thinkers.size).toBe(1);
    world.thinkers.run();
    expect(sec.lightlevel).toBe(0);
  });
});

describe('spawnLightFlash (P_SpawnLightFlash) and the blink (T_LightFlash)', () => {
  it('blinks at random: dark for (P_Random & 7) + 1 tics, bright for (P_Random & 64) + 1', () => {
    const world = litWorld(96, 200, 160);
    const sec = world.level.sectors[1]!;
    sec.special = 1;
    const flash = spawnLightFlash(world, sec);
    expect(flash).toBeInstanceOf(LightFlash);
    // The first wait is a bright one: P_Random 8 → (8 & 64) + 1 = 1.
    expect(flash).toMatchObject({ maxlight: 200, minlight: 96, maxtime: 64, mintime: 7, count: 1 });
    expect(sec.special).toBe(0);
    const levels = lightsPerTic(world, [sec], 90).map(([l]) => l!);
    // Dark 109 & 7 → 6; bright 220 & 64 → 65; dark 222 & 7 → 7; bright 241 & 64 → 65 …
    expect(runs(levels)).toBe('96×6 200×65 96×7 200×12');
  });

  it('VANILLA QUIRK: maxtime 64 is a single bit, so a bright spell lasts 1 tic or 65, nothing between', () => {
    const world = litWorld(96, 200, 160);
    const sec = world.level.sectors[1]!;
    spawnLightFlash(world, sec);
    const levels = lightsPerTic(world, [sec], 35 * 60).map(([l]) => l!);
    const brightSpells = new Set(runs(levels).split(' ').slice(0, -1).filter((r) => r.startsWith('200×')));
    expect([...brightSpells].sort()).toEqual(['200×1', '200×65']);
  });
});

describe('spawnGlowingLight (P_SpawnGlowingLight) and the glow (T_Glow)', () => {
  it('walks the light down and up by 8 a tic, turning back at the ends', () => {
    const world = litWorld(100, 200, 160);
    const sec = world.level.sectors[1]!;
    sec.special = 8;
    const glow = spawnGlowingLight(world, sec);
    expect(glow).toBeInstanceOf(Glow);
    expect(glow).toMatchObject({ maxlight: 200, minlight: 100, direction: -1 });
    expect(sec.special).toBe(0);
    const levels = lightsPerTic(world, [sec], 26).map(([l]) => l!);
    printTable('Glow, 200 down to 100 and back (GLOWSPEED 8)', ['light'], levels.map((l) => [l]));
    expect(levels).toEqual([
      192, 184, 176, 168, 160, 152, 144, 136, 128, 120, 112, 104, // down
      104, // 96 is past the min: step back, turn round
      112, 120, 128, 136, 144, 152, 160, 168, 176, 184, 192, // up
      192, // 200 reaches the max: step back, turn round
      184,
    ]);
    expect(GLOWSPEED).toBe(8);
  });

  it('rolls no dice', () => {
    const world = litWorld(100, 200, 160);
    spawnGlowingLight(world, world.level.sectors[1]!);
    lightsPerTic(world, [], 100);
    expect(world.rng.pRandom()).toBe(8); // still the table's first number
  });
});

describe('spawnFireFlicker (P_SpawnFireFlicker) and the flicker (T_FireFlicker)', () => {
  it('every 4 tics: max − (P_Random & 3) × 16, but never under the darkest neighbour + 16', () => {
    const world = litWorld(144, 200, 180);
    const sec = world.level.sectors[1]!;
    sec.special = 17;
    const flick = spawnFireFlicker(world, sec);
    expect(flick).toBeInstanceOf(FireFlicker);
    expect(flick).toMatchObject({ maxlight: 200, minlight: 160, count: 4 });
    expect(sec.special).toBe(0);
    const levels = lightsPerTic(world, [sec], 32).map(([l]) => l!);
    // P_Random: 8 109 220 222 241 149 107 75 → amounts 0 16 0 32 16 16 48 48.
    const everyFourth = levels.filter((_, i) => i % 4 === 3);
    printTable('Fire flicker, every 4th tic (max 200, min 144 + 16)', ['light'], everyFourth.map((l) => [l]));
    expect(levels.slice(0, 3)).toEqual([200, 200, 200]);
    expect(everyFourth).toEqual([200, 184, 200, 168, 160, 160, 160, 160]);
  });

  it('VANILLA QUIRK: it checks the *current* light minus the amount, so once dim it sticks at the min until it rolls a 0', () => {
    const world = litWorld(144, 200, 180);
    const sec = world.level.sectors[1]!;
    spawnFireFlicker(world, sec);
    const levels = lightsPerTic(world, [sec], 20).map(([l]) => l!).filter((_, i) => i % 4 === 3);
    // Tic 20 rolls 16 at light 168: 168 − 16 < 160 → 160, though max − 16 would be 184.
    expect(levels[3]).toBe(168);
    expect(levels[4]).toBe(160);
  });
});

/** Rooms with these lights, the ones at `tagged` tagged 7: the sectors a light line acts on. */
function taggedWorld(lights: readonly number[], tagged: readonly number[]): World {
  const rooms = lights.map((light, i) => ({ floor: 0, ceiling: 128, light, tag: tagged.includes(i) ? 7 : 0 }));
  const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', rowMap(rooms)))), 'MAP01');
  return newWorld(level, sk_medium, new Random());
}
const LINE = { tag: 7 };
const lightsOf = (world: World): number[] => world.level.sectors.map((s) => s.lightlevel);

describe('evLightTurnOn (EV_LightTurnOn)', () => {
  it('sets every tagged sector to the given light', () => {
    const world = taggedWorld([96, 128, 160, 128], [1, 3]);
    evLightTurnOn(world, LINE, 255);
    expect(lightsOf(world)).toEqual([96, 255, 160, 255]);
    evLightTurnOn(world, LINE, 35);
    expect(lightsOf(world)).toEqual([96, 35, 160, 35]);
  });

  it('with 0, takes the brightest neighbour’s light', () => {
    const world = taggedWorld([96, 64, 160], [1]);
    evLightTurnOn(world, LINE, 0);
    expect(lightsOf(world)).toEqual([96, 160, 160]);
  });

  it('VANILLA QUIRK: with 0, the first tagged sector’s answer is used for all the others too', () => {
    // Room 1's brightest neighbour is 200; room 4's is 120, but it gets 200.
    const world = taggedWorld([200, 64, 96, 120, 64, 96], [1, 4]);
    evLightTurnOn(world, LINE, 0);
    expect(lightsOf(world)).toEqual([200, 200, 96, 120, 200, 96]);
  });
});

describe('evTurnTagLightsOff (EV_TurnTagLightsOff)', () => {
  it('sets each tagged sector to its own darkest neighbour’s light (or keeps its own, if darker)', () => {
    const world = taggedWorld([96, 200, 160, 200, 255, 64], [1, 3, 5]);
    evTurnTagLightsOff(world, LINE);
    // Room 1: min(200, 96, 160) = 96. Room 3: min(200, 160, 255) = 160. Room 5: already the darkest.
    expect(lightsOf(world)).toEqual([96, 96, 160, 160, 255, 64]);
  });
});

describe('evStartLightStrobing (EV_StartLightStrobing)', () => {
  it('starts a slow, out-of-step strobe on each tagged sector', () => {
    const world = taggedWorld([96, 200, 160, 200], [1, 3]);
    evStartLightStrobing(world, LINE);
    const strobes = [...world.thinkers].filter((t): t is Strobe => t instanceof Strobe);
    expect(strobes.map((s) => [world.level.sectors.indexOf(s.sector), s.darktime, s.count])).toEqual([
      [1, SLOWDARK, 1], // (8 & 7) + 1
      [3, SLOWDARK, 6], // (109 & 7) + 1
    ]);
  });

  it('skips a sector whose floor or ceiling is moving (`specialdata`)', () => {
    const world = taggedWorld([96, 200, 160, 200], [1, 3]);
    world.level.sectors[1]!.specialdata = new Strobe(world.level.sectors[1]!); // anything busy
    evStartLightStrobing(world, LINE);
    expect([...world.thinkers].map((t) => (t instanceof Strobe ? world.level.sectors.indexOf(t.sector) : -1))).toEqual([3]);
  });

  it('VANILLA QUIRK: a strobe doesn’t claim its sector, so a second trigger starts a second strobe on it', () => {
    const world = taggedWorld([96, 200, 160], [1]);
    evStartLightStrobing(world, LINE);
    evStartLightStrobing(world, LINE);
    expect(world.thinkers.size).toBe(2);
  });
});
