import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { describeIfWad } from '../../../test/helpers/describeIfWad';
import { emptyTicCmd } from '../../core/game';
import { it_bluecard, it_redskull, wp_shotgun, wp_supershotgun } from '../../core/sim';
import { VIEW_CHARS } from '../config/limits';
import { HeadlessGame, type Observation } from '../HeadlessGame';
import { statusText, viewText } from './view';

describeIfWad('freedoom2.wad', 'the whole view', (wadPath) => {
  const wad = new Uint8Array(readFileSync(wadPath)).buffer;
  const game = new HeadlessGame({ wad, map: 'MAP05' });
  const seen = game.step(emptyTicCmd());
  const withStats = (stats: Partial<Observation['stats']>): Observation => ({ ...seen, stats: { ...seen.stats, ...stats } });

  describe('statusText', () => {
    it('what the status bar shows', () => {
      expect(statusText(seen)).toBe('health 100, armor 0, holding pistol (also fist), bullets 50, no keys');
    });

    it('the other weapons, the ammo you have, the keys by colour', () => {
      const weaponowned = seen.stats.weaponowned.map((owned, i) => owned || i === wp_shotgun || i === wp_supershotgun);
      const cards = seen.stats.cards.map((_, i) => i === it_bluecard || i === it_redskull);
      expect(statusText(withStats({ readyweapon: wp_supershotgun, weaponowned, ammo: [50, 8, 0, 3], cards }))).toBe(
        'health 100, armor 0, holding super shotgun (also fist, pistol, shotgun), bullets 50, shells 8, rockets 3, keys: blue card, red skull',
      );
    });
  });

  it('after a turn, only what may have changed: not every weapon, nor that there are no keys', () => {
    expect(statusText(seen, 'brief')).toBe('health 100, armor 0, holding pistol, bullets 50');
    expect(viewText(seen, game.looks, 'brief')).toBe(viewText(seen, game.looks).replace(' (also fist)', '').replace(', no keys', ''));
  });

  it('status, message, things, room, in that order', () => {
    const text = viewText({ ...seen, message: 'Picked up a clip.' }, game.looks);
    expect(text.split('\n\n')).toEqual([
      'health 100, armor 0, holding pistol (also fist), bullets 50, no keys\nmessage: Picked up a clip.',
      'THINGS\nshotgun: 55 right 8',
      'ROOM\nceiling 128 up\nleft 44-18: wall 100-130\nleft 15 to right 15: door 110-120\nright 18-44: wall 100-130',
    ]);
    expect(viewText(seen, game.looks)).not.toMatch('message');
  });

  it('says when there’s no room to describe', () => {
    expect(viewText({ ...withStats({ health: 0 }), room: seen.room }, game.looks)).toMatch(/^you are dead/);
    expect(viewText({ ...seen, gamestate: 'intermission', room: null, things: [] }, game.looks)).toBe('the level is over');
  });

  it('looking changes nothing, and an observation is plain data', () => {
    const before = game.hash();
    const again = game.observe();
    expect(game.hash()).toBe(before);
    expect(again.room).toEqual(seen.room);
    expect(JSON.parse(JSON.stringify(again.room))).toEqual(again.room);
  });

  it('is never longer than its limit', () => {
    const busy = new HeadlessGame({ wad, map: 'MAP11' });
    for (let look = 0; look < 40; look++) {
      const now = busy.step({ ...emptyTicCmd(), forwardmove: 50, angleturn: 900 }, 6);
      expect(viewText({ ...now, message: 'm'.repeat(300) }, busy.looks).length).toBeLessThanOrEqual(VIEW_CHARS);
    }
  });
});
