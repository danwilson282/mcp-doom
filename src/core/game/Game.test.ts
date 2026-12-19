import { describe, expect, it } from '@jest/globals';
import { Game, TICRATE } from './Game';
import { BT_ATTACK, emptyTicCmd, type TicCmd } from './ticcmd';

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
