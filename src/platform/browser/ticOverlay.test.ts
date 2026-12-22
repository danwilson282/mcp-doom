import { describe, expect, it } from '@jest/globals';
import { BT_ATTACK } from '../../core/game';
import { overlayText, RateMeter } from './ticOverlay';
import { TicClock } from './loop';

describe('RateMeter', () => {
  it('has no reading until a full second has passed', () => {
    const meter = new RateMeter();
    meter.frame(0, 0);
    meter.frame(500, 17);
    expect(meter.ticRate).toBeNull();
    expect(meter.frameRate).toBeNull();
  });

  it.each([60, 144])('measures 35 tics/s and %i frames/s on a %i Hz display', (hz) => {
    const meter = new RateMeter();
    const clock = new TicClock();
    let gametic = 0;
    for (let i = 0; i <= hz * 3; i++) {
      const now = (i * 1000) / hz;
      gametic += clock.ticsDue(now);
      meter.frame(now, gametic);
    }
    expect(meter.ticRate).toBeCloseTo(35, 0);
    expect(meter.frameRate).toBeCloseTo(hz, 0);
  });

  it('settles on 35.0 with 16 ms frames, whose one-second windows never line up with tics', () => {
    // A sampled gametic lags the true count by under one tic, so the reading
    // is off by at most 1/elapsed tics/s: 0.11 after 9 s, under 0.05 after 20 s.
    const meter = new RateMeter();
    const clock = new TicClock();
    let gametic = 0;
    for (let now = 0; now <= 30_000; now += 16) {
      gametic += clock.ticsDue(now);
      meter.frame(now, gametic);
    }
    expect(meter.ticRate!.toFixed(1)).toBe('35.0');
  });

  it('reset forgets the reading (after a pause)', () => {
    const meter = new RateMeter();
    meter.frame(0, 0);
    meter.frame(1000, 35);
    meter.reset();
    expect(meter.ticRate).toBeNull();
  });
});

describe('overlayText', () => {
  it('shows gametic, the rates and the last cmd', () => {
    const text = overlayText({
      gametic: 1234,
      ticRate: 35.02,
      frameRate: 143.9,
      paused: false,
      cmd: { forwardmove: 50, sidemove: -24, angleturn: 640, buttons: BT_ATTACK },
    });
    expect(text).toBe(
      ['gametic   1234', 'tics/s    35.0   fps 144', 'cmd  fwd 50 side -24 turn 640 btn 1'].join('\n'),
    );
  });

  it('counts the secrets found, once a level is running', () => {
    const text = overlayText({
      gametic: 70,
      ticRate: 35,
      frameRate: 60,
      paused: false,
      cmd: { forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 },
      secrets: { found: 1, total: 3 },
    });
    expect(text.split('\n').at(-1)).toBe('secrets   1/3');
  });

  it('shows player 1’s health, armour and items found, before the secrets', () => {
    const text = overlayText({
      gametic: 70,
      ticRate: 35,
      frameRate: 60,
      paused: false,
      cmd: { forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 },
      stats: { health: 101, armor: 3, items: 4, totalitems: 41 },
      secrets: { found: 1, total: 3 },
    });
    expect(text.split('\n').slice(-2)).toEqual(['health    101   armour 3   items 4/41', 'secrets   1/3']);
  });

  it('shows player 1’s ammo of its maximum and the weapons owned, after the secrets', () => {
    const text = overlayText({
      gametic: 70,
      ticRate: 35,
      frameRate: 60,
      paused: false,
      cmd: { forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 },
      secrets: { found: 1, total: 3 },
      kit: {
        ammo: [60, 8, 0, 2],
        maxammo: [400, 100, 600, 100],
        weaponowned: [true, true, true, false, true, false, false, false, false],
        powers: [0, 0, 0, 0, 0, 0],
        cards: [false, false, false, false, false, false],
        message: null,
      },
    });
    expect(text.split('\n').slice(-4)).toEqual([
      'secrets   1/3',
      'ammo      bullets 60/400   shells 8/100   cells 0/600   rockets 2/100',
      'weapons   fist pistol shotgun launcher',
      'keys      none',
    ]);
  });

  it('names the weapon in hand, and the one it’s switching to while a switch is under way', () => {
    const kit = {
      ammo: [50, 8, 0, 0],
      maxammo: [200, 50, 300, 50],
      weaponowned: [true, true, true, false, false, false, false, false, false],
      powers: [0, 0, 0, 0, 0, 0],
      cards: [false, false, false, false, false, false],
      message: null,
      readyweapon: 1,
      pendingweapon: 9, // wp_nochange
    };
    const base = { gametic: 0, ticRate: 35, frameRate: 60, paused: false, cmd: { forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 } };
    expect(overlayText({ ...base, kit }).split('\n')).toContain('in hand   pistol');
    expect(overlayText({ ...base, kit: { ...kit, pendingweapon: 2 } }).split('\n')).toContain('in hand   pistol → shotgun');
  });

  it('lists the power-ups running, with their counters, only when there are any', () => {
    const text = overlayText({
      gametic: 70,
      ticRate: 35,
      frameRate: 60,
      paused: false,
      cmd: { forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 },
      kit: {
        ammo: [50, 0, 0, 0],
        maxammo: [200, 50, 300, 50],
        weaponowned: [true, true, false, false, false, false, false, false, false],
        powers: [0, 12, 0, 2100, 1, 0],
        cards: [false, false, false, false, false, false],
        message: null,
      },
    });
    expect(text.split('\n').at(-1)).toBe('powers    berserk 12   suit 2100   map 1');
  });

  it('lists the keys held, cards then skulls, and the player’s last message if there is one', () => {
    const text = overlayText({
      gametic: 0,
      ticRate: 35,
      frameRate: 60,
      paused: false,
      cmd: { forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 },
      kit: {
        ammo: [50, 0, 0, 0],
        maxammo: [200, 50, 300, 50],
        weaponowned: [true, true, false, false, false, false, false, false, false],
        powers: [0, 0, 0, 0, 0, 0],
        cards: [true, false, false, false, false, true],
        message: 'You need a yellow key to open this door',
      },
    });
    expect(text.split('\n').slice(-2)).toEqual(['keys      blue card   red skull', 'message   You need a yellow key to open this door']);
  });

  it('says paused instead of a rate', () => {
    const text = overlayText({
      gametic: 70,
      ticRate: null,
      frameRate: null,
      paused: true,
      cmd: { forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 },
    });
    expect(text.split('\n')[1]).toBe('tics/s    paused');
  });
});
