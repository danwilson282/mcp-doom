import { describe, expect, it } from '@jest/globals';
import { it_bluecard, pw_strength, wp_shotgun } from '../sim/items';
import { MF_DROPOFF } from '../sim/mobjFlags';
import { playerState, PST_DEAD, PST_LIVE, PST_REBORN } from '../sim/player';
import { damageMobj } from '../sim/interaction';
import { mobjinfo, mobjType } from '../sim/info';
import { ONFLOORZ, spawnMobj } from '../sim/spawn';
import { FACE_LUMPS } from '../ui/statusbar';
import type { PlayableDemo } from './demo';
import { Game, type LevelSource, TICRATE } from './Game';
import { stateHash } from './trace';
import { DOOR_LINE, doorMap } from '../../../test/helpers/doorMap';
import { mapLumps } from '../../../test/helpers/mapBuilder';
import { TWO_ROOM_MAP } from '../../../test/helpers/twoRoomMap';
import { buildWad } from '../../../test/helpers/wadBuilder';
import { type Level, loadLevel } from '../map/Level';
import { ANG90 } from '../math/angle';
import { toFixed } from '../math/fixed';
import { Wad } from '../wad/Wad';
import { MTF_EASY, MTF_HARD } from '../map/loadThings';
import { BUTTONTIME, changeSwitchTexture } from '../sim/specials/switches';
import { Thinker } from '../sim/thinkers';
import { sk_easy, sk_hard, sk_medium } from './skill';
import { BT_ATTACK, BT_USE, emptyTicCmd, type TicCmd } from './ticcmd';

describe('Game', () => {
  it('runs at 35 tics per second (doomdef.h)', () => {
    expect(TICRATE).toBe(35);
  });

  it('starts at gametic 0', () => {
    expect(new Game().gametic).toBe(0);
  });

  it('tick advances gametic by exactly one', () => {
    const game = new Game();
    for (let i = 0; i < 70; i++) game.tick(emptyTicCmd());
    expect(game.gametic).toBe(70);
  });

  it('keeps a copy of the cmd it was given, as G_Ticker copies it into the player', () => {
    const game = new Game();
    const cmd: TicCmd = { forwardmove: 25, sidemove: -24, angleturn: 640, buttons: BT_ATTACK };
    game.tick(cmd);
    cmd.forwardmove = 0; // the caller reusing its object must not rewrite history
    expect(game.cmd).toEqual({ forwardmove: 25, sidemove: -24, angleturn: 640, buttons: BT_ATTACK });
  });
});

/** The two-room fixture: player 1 starts at (64, 64) facing north. */
const twoRooms = (): Level => loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', TWO_ROOM_MAP))), 'MAP01');

/**
 * A recorded run: walk north for a second, turn left while running, strafe
 * right, then let go and glide to a stop. 175 tics, like a tiny demo.
 */
function recording(): TicCmd[] {
  const cmds: TicCmd[] = [];
  const hold = (n: number, c: Partial<TicCmd>): void => {
    for (let i = 0; i < n; i++) cmds.push({ ...emptyTicCmd(), ...c });
  };
  hold(35, { forwardmove: 25 });
  hold(5, { forwardmove: 50, angleturn: 320 });
  hold(30, { forwardmove: 50, angleturn: 1280 });
  hold(35, { sidemove: 40 });
  hold(70, {});
  return cmds;
}

describe('Game with a level', () => {
  it('spawns the player on the player 1 start when a level is loaded', () => {
    const game = new Game();
    expect(game.player).toBeNull();
    game.loadLevel(twoRooms());
    expect(playerState(game.player!)).toMatchObject({ x: toFixed(64), y: toFixed(64), z: 0, angle: ANG90, momx: 0, momy: 0 });
    expect(game.player!.mo.radius).toBe(toFixed(16));
  });

  it('the player is a mobj: its body is in the thinker list and its sector’s thing list', () => {
    const game = new Game();
    game.loadLevel(twoRooms());
    const { mo } = game.player!;
    expect([...game.world!.thinkers]).toEqual([mo]);
    expect(game.level!.sectors[0]!.thinglist).toBe(mo);
    expect(mo.player).toBe(game.player);
  });

  it('hands the wall texture heights the platform gives it to the world (textureheight[], for raise to texture)', () => {
    const game = new Game();
    const heights = (name: string): number => (name === 'STEP16' ? toFixed(16) : toFixed(64));
    game.loadLevel(twoRooms(), heights);
    expect(game.world!.textureheight('STEP16')).toBe(toFixed(16));
  });

  it('refuses a map with no player 1 start', () => {
    const level = loadLevel(Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, things: [] }))), 'MAP01');
    const game = new Game();
    expect(() => game.loadLevel(level)).toThrow(/player 1 start/);
    expect(game.player).toBeNull();
  });

  it('counts leveltime from 0 for each level: it drives the view bob', () => {
    const game = new Game();
    game.tick(emptyTicCmd()); // no level: gametic counts, leveltime doesn't
    game.loadLevel(twoRooms());
    expect(game.leveltime).toBe(0);
    game.tick(emptyTicCmd());
    game.tick(emptyTicCmd());
    expect([game.gametic, game.leveltime]).toEqual([3, 2]);
    game.loadLevel(twoRooms());
    expect(game.leveltime).toBe(0);
  });

  it('moves the player each tic', () => {
    const game = new Game();
    game.loadLevel(twoRooms());
    game.tick({ ...emptyTicCmd(), forwardmove: 25 });
    expect(game.player!.mo.y).toBe(toFixed(64) + 51199);
    expect(game.player!.cmd).toEqual({ ...emptyTicCmd(), forwardmove: 25 }); // G_Ticker hands it the cmd
  });

  it('is deterministic: the same ticcmds always end on the same bits', () => {
    const play = (): Game => {
      const game = new Game();
      game.loadLevel(twoRooms());
      for (const cmd of recording()) game.tick(cmd);
      return game;
    };
    const a = play();
    const b = play();
    expect(playerState(b.player!)).toEqual(playerState(a.player!));
    // Pinned: if this changes, movement maths changed, and every recorded demo would desync.
    // (Lesson 32: before collision this ended at x ≈ -534, through the west wall.
    // Now the player stops against the walls, inside the west room.
    // Lesson 33: stopping dead left it at (16.8, 18.9); sliding carries it into
    // the room’s south-west corner, under 0.03 units off each wall.
    // Lesson 34: the same x and y: the run never leaves the west room's flat
    // floor. Now with feet, eyes and box heights too.
    // Lesson 35b: unchanged, now that the thinker list moves the player's body.)
    expect(a.gametic).toBe(175);
    expect(a.player!.mo.angle).toBe(0xdc400000); // 90° + (5 × 320 + 30 × 1280) << 16
    expect(playerState(a.player!)).toEqual({
      x: 1050345,
      y: 1050339,
      z: 0,
      angle: 0xdc400000,
      momx: 0,
      momy: 0,
      momz: 0,
      floorz: 0,
      ceilingz: toFixed(128),
      viewz: toFixed(41),
      viewheight: toFixed(41),
      deltaviewheight: 0,
      bob: 0,
    });
    expect([a.player!.mo.radius, a.player!.mo.height, a.player!.mo.flags & MF_DROPOFF]).toEqual([toFixed(16), toFixed(56), MF_DROPOFF]);
    expect(a.player!.mo.x).toBeGreaterThanOrEqual(toFixed(16)); // the box stays inside x = 0
  });
});

describe('Game: the map things and the thinker list (Lesson 35a)', () => {
  /**
   * The two-room map (which has a zombieman on hard only) with a barrel on
   * every skill, an imp on hard only, and a health bonus on easy only.
   */
  const withThings = (): Level =>
    loadLevel(
      Wad.fromBuffer(
        buildWad(
          mapLumps('MAP01', {
            ...TWO_ROOM_MAP,
            things: [
              ...TWO_ROOM_MAP.things,
              { x: 32, y: 32, type: 2035 },
              { x: 192, y: 64, type: 3001, options: MTF_HARD },
              { x: 96, y: 96, type: 2014, options: MTF_EASY },
            ],
          }),
        ),
      ),
      'MAP01',
    );

  it('spawns the map things for its skill (default Hurt me plenty) into a fresh world', () => {
    const game = new Game();
    expect(game.skill).toBe(sk_medium);
    expect(game.world).toBeNull();
    game.loadLevel(withThings());
    expect(game.world!.thinkers.size).toBe(2); // the player's body and the barrel
    for (const [skill, count, kills, items] of [
      [sk_easy, 3, 0, 1],
      [sk_hard, 4, 2, 0],
    ] as const) {
      game.skill = skill;
      game.loadLevel(withThings());
      expect([game.world!.thinkers.size, game.world!.totalkills, game.world!.totalitems]).toEqual([count, kills, items]);
    }
  });

  it('-nomonsters (`nomonsters`): the next level spawns without them, and its kill count is 0', () => {
    const game = new Game();
    expect(game.nomonsters).toBe(false);
    game.skill = sk_hard;
    game.nomonsters = true;
    game.loadLevel(withThings());
    expect(game.world!.nomonsters).toBe(true);
    expect([game.world!.thinkers.size, game.world!.totalkills]).toEqual([2, 0]); // the player and the barrel
  });

  it('runs every thinker once a tic, after the player thinks, and not before a level is loaded', () => {
    const game = new Game();
    const order: string[] = [];
    game.tick(emptyTicCmd());
    game.loadLevel(twoRooms());
    game.world!.thinkers.add(
      new (class extends Thinker {
        override think(): void {
          order.push(`thinker sees player y=${game.player!.mo.y}`);
        }
      })(),
    );
    game.tick({ ...emptyTicCmd(), forwardmove: 25 });
    // Added after the player's body, so it runs after the body has moved.
    expect(order).toEqual([`thinker sees player y=${toFixed(64) + 51199}`]);
  });

  it('P_Ticker’s order: the player thinks (thrust) first, but the body moves in its turn in the thinker list', () => {
    // A barrel listed in THINGS before the player 1 start thinks before the
    // player's body: it sees this tic's thrust (momentum) but not yet the move.
    const level = loadLevel(
      Wad.fromBuffer(buildWad(mapLumps('MAP01', { ...TWO_ROOM_MAP, things: [{ x: 32, y: 32, type: 2035 }, ...TWO_ROOM_MAP.things] }))),
      'MAP01',
    );
    const game = new Game();
    game.loadLevel(level);
    const [barrel, body] = [...game.world!.thinkers];
    expect(body).toBe(game.player!.mo);
    const seen: number[][] = [];
    barrel!.think = () => seen.push([game.player!.mo.y, game.player!.mo.momy]);
    game.tick({ ...emptyTicCmd(), forwardmove: 25 });
    expect(seen).toEqual([[toFixed(64), 51199]]);
    expect(game.player!.mo.y).toBe(toFixed(64) + 51199);
  });
});

describe('Game: buttons (Lesson 38b)', () => {
  it('flips a lit button back after its 35 tics, after the thinkers have run (P_Ticker → P_UpdateSpecials)', () => {
    const game = new Game();
    game.loadLevel(twoRooms());
    const world = game.world!;
    const line = world.level.lines[0]!;
    const side = world.level.sides[line.sidenum[0]]!;
    side.midtexture = 'SW1COMP';
    changeSwitchTexture(world, line, true);
    const seen: string[] = [];
    world.thinkers.add(
      new (class extends Thinker {
        override think(): void {
          seen.push(side.midtexture);
        }
      })(),
    );
    for (let tic = 0; tic < BUTTONTIME; tic++) game.tick(emptyTicCmd());
    expect(side.midtexture).toBe('SW1COMP');
    // A thinker never sees it flipped back on the 35th tic: the buttons run after the thinkers.
    expect(seen.every((t) => t === 'SW2COMP')).toBe(true);
  });
});

describe('Game: dying and starting the level again (G_DoReborn)', () => {
  const use: TicCmd = { ...emptyTicCmd(), buttons: BT_USE };

  /** A game whose player walked off the start, armed, and was killed. */
  function deadGame(): Game {
    const game = new Game();
    game.levels = { maps: ['MAP01'], load: twoRooms };
    game.loadLevel(twoRooms());
    for (let i = 0; i < 20; i++) game.tick({ ...emptyTicCmd(), forwardmove: 25 });
    game.player!.weaponowned[2] = true;
    game.player!.killcount = 3;
    damageMobj(game.world!, game.player!.mo, 100);
    return game;
  }

  it('stays dead until use is pressed', () => {
    const game = deadGame();
    for (let i = 0; i < 100; i++) game.tick(emptyTicCmd());
    expect(game.player!.playerstate).toBe(PST_DEAD);
  });

  it('use asks for it; the next tic loads the level afresh and runs its first tic', () => {
    const game = deadGame();
    const { level, player, gametic } = game;
    game.tick(use);
    expect(player!.playerstate).toBe(PST_REBORN);
    expect(game.level === level).toBe(true);
    game.tick(use);
    expect(game.level === level).toBe(false);
    expect(game.player === player).toBe(false);
    expect(game.leveltime).toBe(1);
    expect(game.gametic).toBe(gametic + 2); // the game's own clock runs on
    expect(game.player).toMatchObject({ playerstate: PST_LIVE, health: 100, killcount: 0, damagecount: 0 });
    expect(game.player!.weaponowned[2]).toBe(false); // all you'd found is gone
    expect(playerState(game.player!)).toMatchObject({ x: toFixed(64), y: toFixed(64) });
  });

  it('keeps the random numbers going, so the second try isn’t a replay of the first', () => {
    const game = deadGame();
    game.tick(use);
    const { prndindex } = game.rng.state;
    game.tick(use);
    expect(game.rng.state.prndindex).not.toBe(0);
    expect(game.rng.state.prndindex).toBeGreaterThanOrEqual(prndindex);
  });

  it('measures wall textures as the first load did', () => {
    const game = new Game();
    game.levels = { maps: ['MAP01'], load: twoRooms };
    game.loadLevel(twoRooms(), () => 7);
    damageMobj(game.world!, game.player!.mo, 100);
    game.tick(use);
    game.tick(use);
    expect(game.world!.textureheight('STARTAN3')).toBe(7);
  });

  it('with no `levels` it can’t restart: an error that says so', () => {
    const game = deadGame();
    game.levels = null;
    game.tick(use);
    expect(() => game.tick(use)).toThrow(/Game#levels/);
  });
});

describe('Game: from level to level (G_DoCompleted, G_WorldDone)', () => {
  const use: TicCmd = { ...emptyTicCmd(), buttons: BT_USE };
  /** Every map is the door map, but the face in front of the start is an exit: special 11, or 51 on MAP15. */
  const exitMaps = (maps: string[]): LevelSource => ({
    maps,
    load: (map) => loadLevel(Wad.fromBuffer(buildWad(mapLumps(map, doorMap({ [DOOR_LINE.westFace]: { special: map === 'MAP15' ? 51 : 11 } })))), map),
  });
  const ALL = ['MAP01', 'MAP02', 'MAP15', 'MAP16', 'MAP30', 'MAP31', 'E1M8'];

  function gameOn(map: string, maps = ALL): Game {
    const game = new Game();
    game.levels = exitMaps(maps);
    game.initNew(sk_medium, map);
    return game;
  }
  /** Let go of use, then press it for a tic. */
  function press(game: Game): void {
    game.tick(emptyTicCmd());
    game.tick(use);
  }
  /** Uses the exit switch and runs the tic that acts on it. */
  function exit(game: Game): void {
    press(game);
    game.tick(use);
  }

  /** Gets through the intermission: a press to finish the counting, one to go on, and 10 tics of the next level's name. */
  function moveOn(game: Game): void {
    press(game);
    press(game);
    for (let i = 0; i < 10; i++) game.tick(use);
  }

  it('initNew: the skill, the map, a fresh player, and the random numbers from the start', () => {
    const game = gameOn('MAP01');
    for (let i = 0; i < 50; i++) game.rng.pRandom();
    game.player!.health = 5;
    const again = gameOn('MAP02');
    game.initNew(sk_hard, 'MAP02');
    expect(game).toMatchObject({ skill: sk_hard, gamestate: 'level', map: 'MAP02', leveltime: 0 });
    expect(game.player!.health).toBe(100);
    expect(game.world!.gamemap).toBe(2);
    expect(game.rng.state).toEqual(again.rng.state);
  });

  it('the exit only leaves a note: the tic runs to its end, and the next one acts on it', () => {
    const game = gameOn('MAP01');
    press(game);
    expect([game.gamestate, game.world!.exit, game.leveltime]).toEqual(['level', 'normal', 2]);
    game.tick(use);
    expect([game.gamestate, game.next, game.leveltime]).toEqual(['intermission', 'MAP02', 2]);
  });

  it('the intermission waits for a new press of use or fire; the level stands still', () => {
    const game = gameOn('MAP01');
    exit(game);
    for (let i = 0; i < 50; i++) game.tick(use); // still held from the switch
    expect(game).toMatchObject({ gamestate: 'intermission', map: 'MAP01', leveltime: 2 });
    expect(game.intermission.counts.stage).toBeLessThan(10);
    game.tick(emptyTicCmd());
    game.tick({ ...emptyTicCmd(), buttons: BT_ATTACK });
    expect(game.intermission.counts.stage).toBe(10); // the first press only finishes the counting
    for (let i = 0; i < 50; i++) game.tick({ ...emptyTicCmd(), buttons: BT_ATTACK });
    expect(game.intermission.screen).toBe('stats');
    press(game);
    expect(game.intermission.screen).toBe('leaving');
    for (let i = 0; i < 10; i++) game.tick(emptyTicCmd());
    expect(game.gamestate).toBe('intermission');
    game.tick(emptyTicCmd());
    expect(game).toMatchObject({ gamestate: 'level', map: 'MAP02', leveltime: 1 });
  });

  it('the tally: what the player did, what the level had, the time and the par', () => {
    const game = gameOn('MAP01');
    Object.assign(game.player!, { killcount: 3, itemcount: 1, secretcount: 1 });
    Object.assign(game.world!, { totalkills: 4, totalitems: 2, totalsecret: 3, leveltime: 35 * 40 });
    exit(game);
    press(game);
    expect(game.intermission.counts).toEqual({ stage: 10, kills: 75, items: 50, secrets: 33, time: 40, par: 30 });
  });

  it('ExMy: finishing the secret level is remembered for the episode’s map, until you die or start again', () => {
    const game = gameOn('E1M9', ['E1M4', 'E1M5', 'E1M9']);
    exit(game);
    expect(game.player!.didsecret).toBe(true);
    press(game);
    press(game);
    expect(game.intermission.screen).toBe('map');
    moveOn(game);
    game.tick(emptyTicCmd());
    expect([game.map, game.player!.didsecret]).toEqual(['E1M4', true]);
    game.initNew(sk_medium, 'E1M4');
    expect(game.player!.didsecret).toBe(false);
  });

  it('carries the player over: weapons, ammo, armour, health; not keys, powers or counts (printed)', () => {
    const game = gameOn('MAP01');
    const p = game.player!;
    Object.assign(p, { health: 42, armorpoints: 80, armortype: 1, readyweapon: wp_shotgun, killcount: 9, itemcount: 3, secretcount: 1 });
    p.mo.health = 42;
    p.weaponowned[wp_shotgun] = true;
    p.ammo[1] = 20;
    p.cards[it_bluecard] = true;
    p.powers[pw_strength] = 1;
    const body = p.mo;
    const show = (when: string): void =>
      console.log(`${when.padEnd(6)} health ${p.health}  armour ${p.armorpoints}  shells ${p.ammo[1]}  weapon ${p.readyweapon}  blue card ${p.cards[it_bluecard]}  berserk ${p.powers[pw_strength]! > 0}  kills ${p.killcount}`);
    show('MAP01');
    exit(game);
    moveOn(game);
    game.tick(emptyTicCmd());
    show('MAP02');
    expect(game.map).toBe('MAP02');
    expect(game.player === p).toBe(true);
    expect(p.mo === body).toBe(false); // the same person in a new body
    expect(p.mo.player === p).toBe(true);
    expect(p.mo.health).toBe(42);
    expect(p).toMatchObject({ health: 42, armorpoints: 80, armortype: 1, readyweapon: wp_shotgun, killcount: 0, itemcount: 0, secretcount: 0 });
    expect([p.ammo[1], p.cards[it_bluecard], p.powers[pw_strength]]).toEqual([20, false, 0]);
  });

  it('dying after that starts the same map with nothing: what you brought is lost', () => {
    const game = gameOn('MAP01');
    game.player!.weaponowned[wp_shotgun] = true;
    exit(game);
    moveOn(game);
    game.tick(emptyTicCmd());
    damageMobj(game.world!, game.player!.mo, 1000);
    game.tick(use);
    game.tick(use);
    expect(game.map).toBe('MAP02');
    expect([game.player!.health, game.player!.weaponowned[wp_shotgun]]).toEqual([100, false]);
  });

  it('a level ended by a dead player (a body sliding over the line): the next starts fresh', () => {
    const game = gameOn('MAP01');
    game.player!.weaponowned[wp_shotgun] = true;
    damageMobj(game.world!, game.player!.mo, 100);
    game.world!.exit = 'normal';
    game.tick(emptyTicCmd());
    moveOn(game);
    game.tick(emptyTicCmd());
    expect(game.map).toBe('MAP02');
    expect(game.player).toMatchObject({ health: 100, playerstate: PST_LIVE });
    expect(game.player!.weaponowned[wp_shotgun]).toBe(false);
  });

  it('a restart and an exit asked for in the same tic: the restart wins', () => {
    const game = gameOn('MAP01');
    game.player!.playerstate = PST_REBORN;
    game.world!.exit = 'normal';
    game.tick(emptyTicCmd());
    expect(game).toMatchObject({ gamestate: 'level', map: 'MAP01', leveltime: 1 });
  });

  it('the secret exit goes to MAP31, or to MAP16 if the WAD has no MAP31', () => {
    const next = (maps: string[]): string | null => {
      const game = gameOn('MAP15', maps);
      exit(game);
      return game.next;
    };
    expect([next(ALL), next(['MAP15', 'MAP16'])]).toEqual(['MAP31', 'MAP16']);
  });

  it('after the last map the WAD has, back to the title', () => {
    const game = gameOn('MAP02', ['MAP01', 'MAP02']);
    exit(game);
    expect(game).toMatchObject({ gamestate: 'intermission', next: null });
    moveOn(game);
    game.tick(emptyTicCmd());
    expect(game.gamestate).toBe('demoscreen');
  });

  /** Runs tics without input until the game shows something else, and returns how many. */
  function ticsHere(game: Game): number {
    const { gamestate } = game;
    let tics = 0;
    for (; game.gamestate === gamestate && tics < 5000; tics++) game.tick(emptyTicCmd());
    return tics;
  }

  it('some MAPxx levels have a text between the intermission and the next level, until a button is pressed', () => {
    const game = gameOn('MAP06', ['MAP06', 'MAP07']);
    exit(game);
    moveOn(game);
    expect(game).toMatchObject({ gamestate: 'finale', next: 'MAP07' });
    expect(ticsHere(game)).toBe(5000); // it waits
    game.tick(use);
    expect(game.gamestate).toBe('finale');
    game.tick(emptyTicCmd());
    expect(game).toMatchObject({ gamestate: 'level', map: 'MAP07', leveltime: 1 });
  });

  it('MAP15 has one only by its secret exit', () => {
    const states = (['secret', 'normal'] as const).map((kind) => {
      const game = gameOn('MAP15');
      game.world!.exit = kind;
      game.tick(emptyTicCmd());
      moveOn(game);
      game.tick(emptyTicCmd());
      return [game.gamestate, game.map];
    });
    expect(states).toEqual([['finale', 'MAP15'], ['level', 'MAP16']]);
  });

  it('MAP30’s text leads back to the title', () => {
    const game = gameOn('MAP30');
    exit(game);
    moveOn(game);
    expect(game.gamestate).toBe('finale');
    for (let i = 0; i < 60; i++) game.tick(emptyTicCmd());
    game.tick(use);
    game.tick(emptyTicCmd());
    expect(game.gamestate).toBe('demoscreen');
  });

  it('ExM8 has no intermission: the text, then a melt to the picture, which stays until a new game', () => {
    const game = gameOn('E1M8');
    exit(game);
    expect([game.gamestate, game.finale.stage, game.wipes]).toEqual(['finale', 'text', true]);
    game.wiped();
    let melts = 0;
    for (let i = 0; i < 5000; i++) {
      game.tick(i % 2 ? use : emptyTicCmd());
      if (game.wipes) melts++;
      game.wiped();
    }
    expect([game.gamestate, game.finale.stage, melts]).toEqual(['finale', 'picture', 1]);
    game.deferInitNew(sk_medium, 'MAP01');
    game.tick(emptyTicCmd());
    expect(game).toMatchObject({ gamestate: 'level', map: 'MAP01' });
  });
});

describe('Game and the HUD', () => {
  it('shows a pickup’s message from the tic it happens, for 140 tics, and empties the player’s mailbox', () => {
    const game = new Game();
    game.loadLevel(twoRooms());
    const armour = spawnMobj(game.world!, toFixed(64), toFixed(100), ONFLOORZ, mobjinfo[mobjType('MT_MISC0')]!);
    const shown: number[] = [];
    let taken = 0;
    for (let t = 1; t <= 250; t++) {
      game.tick({ ...emptyTicCmd(), forwardmove: t < 20 ? 25 : 0 });
      if (!taken && armour.removed) taken = t;
      if (game.hud.message === 'Picked up the armor.') shown.push(t);
    }
    expect(taken).toBeGreaterThan(0);
    expect([shown[0], shown.length]).toEqual([taken, 140]);
    expect(game.player!.message).toBeNull();
  });
});

describe('Game and the status bar', () => {
  it('ticks the face with M_Random, so it can’t shift the sim’s dice', () => {
    const game = new Game();
    game.loadLevel(twoRooms());
    const { prndindex, rndindex } = game.rng.state;
    for (let i = 0; i < 40; i++) game.tick(emptyTicCmd());
    expect(game.rng.state).toEqual({ prndindex, rndindex: rndindex + 40 });
  });

  it('shows the dead face when the player dies, and a live one on the next try', () => {
    const game = new Game();
    game.levels = { maps: ['MAP01'], load: twoRooms };
    game.initNew(sk_medium, 'MAP01');
    game.tick(emptyTicCmd());
    damageMobj(game.world!, game.player!.mo, 1000);
    game.tick(emptyTicCmd());
    expect(FACE_LUMPS[game.statusbar.faceindex]).toBe('STFDEAD0');
    game.player!.playerstate = PST_REBORN;
    game.tick(emptyTicCmd());
    expect(FACE_LUMPS[game.statusbar.faceindex]).toMatch(/^STFST0/);
  });
});

describe('Game: the title, the menu and who gets a key', () => {
  const down = (key: string) => ({ type: 'keydown', key }) as const;
  function atTitle(maps = ['MAP01']): Game {
    const game = new Game();
    game.levels = { maps, load: (map) => loadLevel(Wad.fromBuffer(buildWad(mapLumps(map, TWO_ROOM_MAP))), map) };
    game.startTitle();
    return game;
  }
  const press = (game: Game, ...keys: string[]): boolean[] => keys.map((key) => game.responder(down(key)));

  it('the title shows with no level, and its pages take turns', () => {
    const game = atTitle();
    expect([game.gamestate, game.level, game.title.page]).toEqual(['demoscreen', null, 'TITLEPIC']);
    for (let i = 0; i < 385; i++) game.tick(emptyTicCmd());
    expect(game.title.page).toBe('CREDIT');
  });

  it('any key on the title opens the menu, but letting one go doesn’t', () => {
    const game = atTitle();
    expect(game.responder({ type: 'keyup', key: 'x' })).toBe(false);
    expect(game.menu.active).toBe(false);
    expect(press(game, 'x')).toEqual([true]);
    expect(game.menu.active).toBe(true);
  });

  it('New Game → skill → the level starts, on the next tic', () => {
    const game = atTitle();
    game.rng.pRandom();
    press(game, 'x', 'enter', 'down', 'enter');
    expect([game.gamestate, game.starting, game.menu.active]).toEqual(['demoscreen', true, false]);
    game.tick(emptyTicCmd());
    expect([game.gamestate, game.starting, game.map, game.skill, game.leveltime]).toEqual(['level', false, 'MAP01', sk_hard, 1]);
  });

  it('with episodes, the game starts at the first map of the one chosen', () => {
    const game = atTitle(['E1M1', 'E1M2', 'E2M1']);
    press(game, 'x', 'enter', 'down', 'enter', 'enter');
    game.tick(emptyTicCmd());
    expect(game.map).toBe('E2M1');
  });

  it('a WAD without MAP01 starts at the first map it has', () => {
    const game = atTitle(['MAP07']);
    press(game, 'x', 'enter', 'enter');
    game.tick(emptyTicCmd());
    expect(game.map).toBe('MAP07');
  });

  it('the level waits while the menu is open, then carries on', () => {
    const game = atTitle();
    game.initNew(sk_medium, 'MAP01');
    game.menu.open();
    game.tick({ ...emptyTicCmd(), forwardmove: 25 });
    expect(game.leveltime).toBe(1); // the first tic runs anyway: it sets the eyes' height
    const before = [playerState(game.player!), game.rng.state.prndindex];
    for (let i = 0; i < 10; i++) game.tick({ ...emptyTicCmd(), forwardmove: 25 });
    expect([playerState(game.player!), game.rng.state.prndindex]).toEqual(before);
    expect([game.leveltime, game.gametic]).toEqual([1, 11]);
    press(game, 'escape');
    game.tick(emptyTicCmd());
    expect(game.leveltime).toBe(2);
  });

  it('in a level the menu gets keys first, then the HUD, then whoever is next', () => {
    const game = atTitle();
    game.initNew(sk_medium, 'MAP01');
    expect(press(game, 'up', 'enter')).toEqual([false, false]); // no message yet to show again
    game.player!.message = 'hello';
    game.tick(emptyTicCmd());
    for (let i = 0; i < 140; i++) game.tick(emptyTicCmd());
    expect(game.hud.message).toBeNull();
    expect(press(game, 'enter')).toEqual([true]);
    expect(game.hud.message).toBe('hello');
    press(game, 'escape');
    expect(press(game, 'up', 'enter')).toEqual([true, true]); // the menu's now: up to Quit, and choose it
    expect(game.menu.message).not.toBeNull();
  });

  it('Quit goes back to the title; the level stays behind it until a new game', () => {
    const game = atTitle();
    game.initNew(sk_medium, 'MAP01');
    game.tick(emptyTicCmd());
    press(game, 'escape', 'q', 'enter', 'y');
    expect([game.gamestate, game.title.page, game.menu.active]).toEqual(['demoscreen', 'TITLEPIC', false]);
    const { leveltime } = game;
    game.tick(emptyTicCmd());
    expect(game.leveltime).toBe(leveltime);
    press(game, 'x', 'n', 'enter', 'enter');
    game.tick(emptyTicCmd());
    expect([game.gamestate, game.leveltime]).toEqual(['level', 1]);
  });
});

describe('Game: the options', () => {
  function playing(): Game {
    const game = new Game();
    game.levels = { maps: ['MAP01'], load: twoRooms };
    game.initNew(sk_medium, 'MAP01');
    game.tick(emptyTicCmd());
    return game;
  }
  const press = (game: Game, ...keys: string[]): void => keys.forEach((key) => game.responder({ type: 'keydown', key }));

  it('turning messages off says so, then the pickups are silent', () => {
    const game = playing();
    press(game, 'escape', 'o', 'enter', 'm', 'enter');
    game.tick(emptyTicCmd()); // the HUD's clock runs while the menu is open
    expect(game.hud.message).toBe('Messages OFF');
    for (let i = 0; i < 140; i++) game.tick(emptyTicCmd());
    game.player!.message = 'a clip';
    game.tick(emptyTicCmd());
    expect(game.hud.message).toBeNull();
    press(game, 'enter');
    game.tick(emptyTicCmd());
    expect(game.hud.message).toBe('Messages ON');
  });

  it('End Game goes back to the title', () => {
    const game = playing();
    press(game, 'escape', 'o', 'enter', 'e', 'enter', 'y');
    expect(game.gamestate).toBe('demoscreen');
    press(game, 'x', 'enter', 'enter'); // Options again, and End Game: nothing to end
    expect([game.menu.message, game.menu.current]).toEqual([null, 'options']);
  });
});

describe('Game: when the screen should melt (wipegamestate)', () => {
  function playing(): Game {
    const game = new Game();
    game.levels = { maps: ['MAP01', 'MAP02'], load: twoRooms };
    game.startTitle();
    return game;
  }
  /** Whether it melts now; then the screen has been drawn, so not again. */
  const melts = (game: Game): boolean => {
    const { wipes } = game;
    game.wiped();
    return wipes;
  };

  it('not for the title at the start, nor with no level to show', () => {
    expect(new Game().wipes).toBe(false);
    expect(playing().wipes).toBe(false);
    const game = new Game();
    game.wiped(); // an empty screen drawn before there's a WAD isn't a level
    game.startTitle();
    expect(game.wipes).toBe(false);
  });

  it('for a new game, once; and back to the title', () => {
    const game = playing();
    game.initNew(sk_medium, 'MAP01');
    expect([melts(game), melts(game)]).toEqual([true, false]);
    game.tick(emptyTicCmd());
    expect(melts(game)).toBe(false);
    game.startTitle();
    expect(melts(game)).toBe(true);
  });

  it('for a level after a level too: dying and starting again', () => {
    const game = playing();
    game.initNew(sk_medium, 'MAP01');
    game.wiped();
    game.player!.playerstate = PST_REBORN;
    game.tick(emptyTicCmd());
    expect(melts(game)).toBe(true);
  });

  it('for the intermission', () => {
    const game = playing();
    game.initNew(sk_medium, 'MAP01');
    game.wiped();
    game.world!.exit = 'normal';
    game.tick(emptyTicCmd());
    expect([game.gamestate, melts(game)]).toEqual(['intermission', true]);
  });
});

describe('Game: the sounds', () => {
  it('are the last tic’s: a new tic starts with none', () => {
    const game = new Game();
    game.loadLevel(twoRooms());
    const heard: string[] = [];
    for (let tic = 1; tic <= 40; tic++) {
      game.tick({ ...emptyTicCmd(), buttons: tic > 20 ? BT_ATTACK : 0 });
      heard.push(...game.sounds.map(({ sfx }) => `${tic} ${sfx}`));
    }
    expect(heard).toEqual(['25 pistol', '39 pistol']);
  });

  it('the menu’s wait for the next tic, and the intermission’s come from its own', () => {
    const game = new Game();
    game.levels = { maps: ['MAP01'], load: (map) => loadLevel(Wad.fromBuffer(buildWad(mapLumps(map, TWO_ROOM_MAP))), map) };
    game.loadLevel(twoRooms());
    const press = (key: string) => game.responder({ type: 'keydown', key });
    const heard = (buttons = 0): string[] => {
      game.tick({ ...emptyTicCmd(), buttons });
      return game.sounds.map(({ sfx }) => sfx);
    };
    heard();
    press('escape');
    press('down');
    expect(game.sounds).toEqual([]);
    expect(heard()).toEqual(['swtchn', 'pstop']);
    expect(heard()).toEqual([]);
    press('escape');
    expect(heard()).toEqual(['swtchx']);
    game.world!.exit = 'normal';
    heard();
    expect(game.gamestate).toBe('intermission');
    expect(heard(BT_ATTACK)).toEqual(['barexp']);
  });
});

describe('Game: the music (S_ChangeMusic)', () => {
  const use: TicCmd = { ...emptyTicCmd(), buttons: BT_USE };
  function gameWith(maps: string[]): Game {
    const game = new Game();
    game.levels = { maps, load: (map) => loadLevel(Wad.fromBuffer(buildWad(mapLumps(map, TWO_ROOM_MAP))), map) };
    return game;
  }
  /** Ends the level and runs the tic that acts on it. */
  function finish(game: Game): void {
    game.world!.exit = 'normal';
    game.tick(emptyTicCmd());
  }
  /** Presses use, on and off, until the game shows something else. */
  function pressOn(game: Game): void {
    const { gamestate } = game;
    for (let i = 0; i < 500 && game.gamestate === gamestate; i++) game.tick(i % 2 ? use : emptyTicCmd());
  }

  it('none to start with; the title’s plays once, and depends on the kind of WAD', () => {
    const [mapxx, exmy] = [gameWith(['MAP01']), gameWith(['E1M1'])];
    expect(mapxx.music).toBeNull();
    mapxx.startTitle();
    exmy.startTitle();
    expect([mapxx.music, exmy.music]).toEqual([{ lump: 'D_DM2TTL', looping: false }, { lump: 'D_INTRO', looping: false }]);
  });

  it('MAPxx: the level’s, the intermission’s, the story’s, then the next level’s, over and over', () => {
    const game = gameWith(['MAP06', 'MAP07']);
    game.initNew(sk_medium, 'MAP06');
    const heard = [game.music];
    finish(game);
    heard.push(game.music);
    pressOn(game);
    heard.push(game.music);
    for (let i = 0; i < 60; i++) game.tick(emptyTicCmd());
    pressOn(game);
    heard.push(game.music);
    expect(heard).toEqual(['D_THE_DA', 'D_DM2INT', 'D_READ_M', 'D_SHAWN'].map((lump) => ({ lump, looping: true })));
  });

  it('ExMy has its own for the intermission and the end; episode 3’s picture changes it once more', () => {
    const [one, three] = [gameWith(['E1M1', 'E1M2']), gameWith(['E3M8'])];
    one.initNew(sk_medium, 'E1M1');
    finish(one);
    expect(one.music).toEqual({ lump: 'D_INTER', looping: true });
    three.initNew(sk_medium, 'E3M8');
    finish(three);
    expect(three.music).toEqual({ lump: 'D_VICTOR', looping: true });
    for (let i = 0; i < 5000 && three.finale.stage === 'text'; i++) three.tick(emptyTicCmd());
    expect(three.music).toEqual({ lump: 'D_BUNNY', looping: false });
  });

  it('a song that’s already on carries on: dying doesn’t start it again', () => {
    const game = gameWith(['MAP01']);
    game.initNew(sk_medium, 'MAP01');
    const { music } = game;
    expect(music?.lump).toBe('D_RUNNIN');
    game.player!.playerstate = PST_REBORN;
    game.tick(emptyTicCmd());
    expect(game.leveltime).toBe(1);
    expect(game.music).toBe(music); // the very same object: that's how a player can tell
  });
});

describe('Game: demos (G_DoPlayDemo, D_AdvanceDemo)', () => {
  const north: TicCmd = { ...emptyTicCmd(), forwardmove: 50 };
  const demo = (tics: number, more: Partial<PlayableDemo> = {}): PlayableDemo => ({
    ...{ skill: sk_hard, episode: 1, map: 1, mapName: 'MAP01', deathmatch: false, respawn: false, fast: false, nomonsters: true, consoleplayer: 0 },
    players: [true, false, false, false],
    cmds: Array<TicCmd>(tics).fill(north),
    ...more,
  });
  function gameWith(demos: Record<string, PlayableDemo> = {}, maps = ['MAP01', 'MAP02']): Game {
    const game = new Game();
    game.levels = { maps, load: (map) => loadLevel(Wad.fromBuffer(buildWad(mapLumps(map, TWO_ROOM_MAP))), map), demo: (name) => demos[name] ?? null };
    return game;
  }
  const tics = (game: Game, n: number, cmd = emptyTicCmd()): void => {
    for (let i = 0; i < n; i++) game.tick(cmd);
  };

  it('starts on the next tic, which plays its first cmd; the keyboard is ignored', () => {
    const game = gameWith();
    game.playDemo(demo(10));
    expect([game.demo, game.starting]).toEqual([null, true]);
    game.tick({ ...emptyTicCmd(), sidemove: 40 });
    expect(game).toMatchObject({ gamestate: 'level', map: 'MAP01', skill: sk_hard, leveltime: 1, cmd: north, demo: { tic: 1, length: 10 } });
  });

  it('plays the same as giving the cmds by hand', () => {
    const [recorded, byHand] = [gameWith(), gameWith()];
    recorded.playDemo(demo(30));
    tics(recorded, 30);
    byHand.nomonsters = true;
    byHand.initNew(sk_hard, 'MAP01');
    tics(byHand, 30, north);
    expect(stateHash(recorded)).toBe(stateHash(byHand));
  });

  it('at its end the title carries on, and your own settings are back', () => {
    const game = gameWith();
    game.skill = sk_easy;
    game.startTitle();
    game.playDemo(demo(5));
    tics(game, 5);
    expect(game.gamestate).toBe('level');
    game.tick(emptyTicCmd());
    expect(game).toMatchObject({ gamestate: 'demoscreen', demo: null, skill: sk_easy, nomonsters: false });
  });

  it('the title and the demos take turns; ones it can’t play are left out', () => {
    const game = gameWith({ DEMO1: demo(20), DEMO3: demo(30, { mapName: 'MAP02' }) });
    game.startTitle();
    const shown: [string, number][] = [];
    for (let i = 0; i < 385 + 20 + 200 + 385 + 30 + 5; i++) {
      game.tick(emptyTicCmd());
      const now = game.demo ? game.map! : game.title.page;
      if (shown.at(-1)?.[0] === now) shown.at(-1)![1]++;
      else shown.push([now, 1]);
    }
    expect(shown.map(([what]) => what)).toEqual(['TITLEPIC', 'MAP01', 'CREDIT', 'TITLEPIC', 'MAP02', 'TITLEPIC']);
    expect([shown[1]![1], shown[4]![1]]).toEqual([20, 30]);
    expect(game.music).toEqual({ lump: 'D_DM2TTL', looping: false }); // again, after the level's
  });

  it('any key brings up the menu, which doesn’t hold a demo still; a new game ends it', () => {
    const game = gameWith();
    game.playDemo(demo(500));
    tics(game, 5);
    expect(game.responder({ type: 'keydown', key: 'a' })).toBe(true);
    expect(game.menu.active).toBe(true);
    tics(game, 5);
    expect(game.leveltime).toBe(10);
    game.deferInitNew(sk_easy, 'MAP02');
    tics(game, 1);
    expect(game).toMatchObject({ map: 'MAP02', demo: null, skill: sk_easy, nomonsters: false });
  });

  it('counts its tics from its own start, however long the title was up: homing rockets steer on every 4th', () => {
    const game = gameWith();
    game.startTitle();
    tics(game, 3);
    game.playDemo(demo(10));
    tics(game, 1);
    expect(game.world!.gametic).toBe(0);
    tics(game, 4);
    expect([game.world!.gametic, game.gametic]).toEqual([4, 8]);
  });

  it('going to the title ends it too', () => {
    const game = gameWith();
    game.playDemo(demo(500));
    tics(game, 5);
    game.startTitle();
    tics(game, 5);
    expect(game).toMatchObject({ gamestate: 'demoscreen', demo: null });
  });
});
