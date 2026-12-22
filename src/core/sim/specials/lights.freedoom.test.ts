import { expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../../test/helpers/describeIfWad';
import { Game } from '../../game';
import { emptyTicCmd } from '../../game/ticcmd';
import { loadLevel } from '../../map/Level';
import { Wad } from '../../wad/Wad';
import { FireFlicker, Glow, LightFlash, Strobe } from './lights';

/** MAP01's lit sectors, by special: blinks (1), glows (8), the one synced fast strobe (13) and flickers (17). */
const BLINKS = [1, 80, 99, 194];
const GLOWS = [39, 40, 62, 127, 133, 139, 140, 151, 153, 167];
const STROBE = 13;
const FLICKERS = [144, 149];

describeIfWad('freedoom2.wad', 'MAP01’s lights (freedoom2.wad)', (wadPath) => {
  const wad = Wad.fromBuffer(new Uint8Array(readFileSync(wadPath)).buffer);

  function startMap01() {
    const level = loadLevel(wad, 'MAP01');
    const game = new Game();
    game.loadLevel(level);
    return { level, game };
  }

  it('starts one light thinker per lit sector, of the right kind, and clears their specials', () => {
    const { level, game } = startMap01();
    const lights = [...game.world!.thinkers].filter(
      (t) => t instanceof LightFlash || t instanceof Glow || t instanceof Strobe || t instanceof FireFlicker,
    );
    const kinds = (type: abstract new (...args: never[]) => unknown) =>
      lights.filter((t) => t instanceof type).map((t) => level.sectors.indexOf(t.sector));
    expect(kinds(LightFlash)).toEqual(BLINKS);
    expect(kinds(Glow)).toEqual(GLOWS);
    expect(kinds(Strobe)).toEqual([STROBE]);
    expect(kinds(FireFlicker)).toEqual(FLICKERS);
    for (const i of [...BLINKS, ...GLOWS, STROBE, ...FLICKERS]) expect(level.sectors[i]!.special).toBe(0);
  });

  it('changes their light tic by tic (printed)', () => {
    const { level, game } = startMap01();
    const watch = { 'blink 80': 80, 'glow 151': 151, 'glow 39': 39, 'strobe 13': STROBE, 'flicker 149': 149 };
    const rows: number[][] = [];
    for (let tic = 1; tic <= 40; tic++) {
      game.tick(emptyTicCmd());
      rows.push(Object.values(watch).map((i) => level.sectors[i]!.lightlevel));
    }
    const header = `tic ${Object.keys(watch).map((k) => k.padStart(12)).join('')}`;
    const body = rows.map((r, i) => `${String(i + 1).padStart(3)} ${r.map((v) => String(v).padStart(12)).join('')}`);
    console.log(`MAP01's lights, the first 40 tics\n${header}\n${body.join('\n')}`);

    const col = (k: number) => rows.map((r) => r[k]!);
    // The synced strobe: dark on tic 1 for FASTDARK (15), bright for 5.
    expect(col(3).slice(0, 21)).toEqual([...Array<number>(15).fill(128), ...Array<number>(5).fill(255), 128]);
    // The pit glows 176 → 128 and back, 8 a tic; it never shows 128 itself.
    expect(col(1).slice(0, 14)).toEqual([168, 160, 152, 144, 136, 136, 144, 152, 160, 168, 168, 160, 152, 144]);
    // Sector 39's darkest neighbour is as bright as it is: its glow can't move.
    expect(new Set(col(2))).toEqual(new Set([128]));
  });

  it('is deterministic: two games light up identically', () => {
    const run = () => {
      const { level, game } = startMap01();
      const seen: number[] = [];
      for (let tic = 0; tic < 200; tic++) {
        game.tick(emptyTicCmd());
        seen.push(...[...BLINKS, ...FLICKERS].map((i) => level.sectors[i]!.lightlevel));
      }
      return seen;
    };
    expect(run()).toEqual(run());
  });
});
