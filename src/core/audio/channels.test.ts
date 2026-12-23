import { describe, expect, it } from '@jest/globals';
import { ANG180, ANG270, ANG45, ANG90 } from '../math/angle';
import { toFixed } from '../math/fixed';
import { adjustSoundParams, type Listener, NUM_CHANNELS, SoundChannels, type SoundOutput } from './channels';
import { SFX_NAMES, SFX_PRIORITY, type SfxName, type SoundOrigin } from './sounds';

const at = (x: number, y: number, removed = false) => ({ x: toFixed(x), y: toFixed(y), removed });
/** At the middle of the map, facing `angle` (north unless given). */
const listener = (angle = ANG90): Listener => ({ ...at(0, 0), angle });

describe('adjustSoundParams (S_AdjustSoundParams)', () => {
  it('volume and separation around a listener facing north (printed)', () => {
    const places: [string, number, number][] = [
      ['ahead', 0, 100],
      ['left', -100, 0],
      ['right', 100, 0],
      ['behind', 0, -100],
      ['front left', -100, 100],
      ['left, 160', -160, 0],
      ['left, 420', -420, 0],
      ['left, 680', -680, 0],
      ['left, 1191', -1191, 0],
      ['left, 1200', -1200, 0],
      ['left, 1300', -1300, 0],
    ];
    const rows = places.map(([name, x, y]) => {
      const heard = adjustSoundParams(listener(), at(x, y), 1);
      return `${name.padEnd(11)} ${heard ? `volume ${String(heard.volume).padStart(3)}  sep ${String(heard.sep).padStart(3)}` : 'not heard'}`;
    });
    console.log(rows.join('\n'));
    expect(rows).toEqual([
      'ahead       volume 127  sep 129', // VANILLA QUIRK: a hair to the right, and so is behind
      'left        volume 127  sep  33',
      'right       volume 127  sep 224',
      'behind      volume 127  sep 129',
      'front left  volume 127  sep  61',
      'left, 160   volume 127  sep  33',
      'left, 420   volume  95  sep  33',
      'left, 680   volume  63  sep  33',
      'left, 1191  volume   1  sep  33',
      'left, 1200  not heard',
      'left, 1300  not heard',
    ]);
  });

  it('it’s where it is from where you’re facing that counts', () => {
    const sep = (angle: number): number => adjustSoundParams(listener(angle), at(0, 100), 1)!.sep;
    expect(sep(0)).toBeLessThan(40); // facing east, north is on the left
    expect(sep(ANG180)).toBeGreaterThan(220);
    expect(sep(ANG270)).toBeGreaterThanOrEqual(127); // behind
    expect(sep(ANG270)).toBeLessThanOrEqual(129);
    expect(sep(ANG45)).toBeLessThan(sep(ANG90));
  });

  it('VANILLA QUIRK: on any map 8, nothing is too far away to hear', () => {
    expect(adjustSoundParams(listener(), at(5000, 0), 8)!.volume).toBe(15);
    expect(adjustSoundParams(listener(), at(680, 0), 8)!.volume).toBe(15 + 56);
    expect(adjustSoundParams(listener(), at(100, 0), 8)!.volume).toBe(127);
  });
});

describe('SFX_PRIORITY (S_sfx)', () => {
  it('a lower number matters more', () => {
    expect(SFX_NAMES).toHaveLength(107);
    const { pldeth, pistol, posact, stnmov, cybsit } = SFX_PRIORITY;
    expect([pldeth, pistol, cybsit, stnmov, posact]).toEqual([32, 64, 92, 119, 120]);
  });
});

/** Speakers that write down what each channel is doing. */
class FakeOutput implements SoundOutput {
  readonly playing: (string | null)[] = Array<string | null>(NUM_CHANNELS).fill(null);
  readonly log: string[] = [];
  broken = false;
  start(channel: number, sfx: SfxName, volume: number, sep: number): boolean {
    if (this.broken) return false;
    this.playing[channel] = sfx;
    this.log.push(`${channel} ${sfx} ${volume} ${sep}`);
    return true;
  }
  update(channel: number, volume: number, sep: number): void {
    this.log.push(`${channel} ~ ${volume} ${sep}`);
  }
  stop(channel: number): void {
    this.playing[channel] = null;
    this.log.push(`${channel} stop`);
  }
  isPlaying(channel: number): boolean {
    return this.playing[channel] !== null;
  }
}

function setup() {
  const out = new FakeOutput();
  const channels = new SoundChannels(out);
  const me = listener();
  const start = (sfx: SfxName, origin: SoundOrigin | null = at(0, 50)): boolean => channels.start({ sfx, origin }, me, 1);
  /** What's playing, in channel order. */
  const playing = (): string => out.playing.filter(Boolean).join(' ');
  return { out, channels, me, start, playing };
}

describe('SoundChannels#start (S_StartSound, S_getChannel)', () => {
  it('your own sounds, and those from nowhere, are at full volume in the middle', () => {
    const { out, start, me } = setup();
    start('pistol', me);
    start('itemup', null);
    start('plpain', at(0, 0)); // another thing, on the same spot
    expect(out.log).toEqual(['0 pistol 127 128', '1 itemup 127 128', '2 plpain 127 128']);
  });

  it('one too far away takes no channel', () => {
    const { start, out } = setup();
    expect(start('posit1', at(2000, 0))).toBe(false);
    expect(out.log).toEqual([]);
  });

  it('one sound per origin: a monster’s new one cuts its old one', () => {
    const { start, playing } = setup();
    const zombie = at(0, 50);
    start('posit1', zombie);
    start('posit2'); // another zombie
    start('popain', zombie);
    expect(playing()).toBe('popain posit2');
  });

  it('VANILLA QUIRK: “nowhere” counts as an origin too, so a chime cuts a chime', () => {
    const { start, playing } = setup();
    start('itemup', null);
    start('pistol');
    start('wpnup', null);
    expect(playing()).toBe('wpnup pistol');
  });

  it('with all 8 busy, a new sound takes the first channel that’s no more important', () => {
    const { start, playing } = setup();
    for (const sfx of ['pistol', 'pldeth', 'posact', 'stnmov', 'pistol', 'pistol', 'pistol', 'pistol'] as const) start(sfx);
    expect(start('rxplod')).toBe(true); // 70: not over a 64 or a 32, but over the mutter's 120
    expect(playing()).toBe('pistol pldeth rxplod stnmov pistol pistol pistol pistol');
    expect(start('posact')).toBe(false); // 120: nothing here matters as little
    expect(start('shotgn')).toBe(true); // 64: as important will do
    expect(playing()).toBe('shotgn pldeth rxplod stnmov pistol pistol pistol pistol');
  });

  it('no speakers yet, or no such sound: the channel stays free', () => {
    const { out, start, playing } = setup();
    out.broken = true;
    expect(start('pistol')).toBe(false);
    out.broken = false;
    start('shotgn');
    expect(playing()).toBe('shotgn');
    expect(out.log).toEqual(['0 shotgn 127 129']);
  });
});

describe('SoundChannels#update (S_UpdateSounds)', () => {
  it('a sound follows what’s making it, and you as you turn', () => {
    const { out, channels, me, start } = setup();
    const imp = { ...at(-100, 0) };
    start('bgsit1', imp);
    imp.x = toFixed(680);
    channels.update(me, 1);
    channels.update({ ...me, angle: ANG270 }, 1);
    expect(out.log).toEqual(['0 bgsit1 127 33', '0 ~ 63 224', '0 ~ 63 33']);
    imp.x = toFixed(1300);
    channels.update(me, 1);
    expect(out.playing[0]).toBeNull();
  });

  it('your own sounds and those from nowhere are left alone', () => {
    const { out, channels, me, start } = setup();
    start('pistol', me);
    start('itemup', null);
    out.log.length = 0;
    channels.update(me, 1);
    expect(out.log).toEqual([]);
  });

  it('one that’s finished frees its channel', () => {
    const { out, channels, me, start, playing } = setup();
    start('pistol');
    start('posact');
    out.playing[0] = null;
    channels.update(me, 1);
    start('shotgn');
    expect(playing()).toBe('shotgn posact');
    expect(channels.playing.map((c) => c?.sfx ?? null).slice(0, 3)).toEqual(['shotgn', 'posact', null]);
  });

  it('a thing that’s been removed falls silent (P_RemoveMobj)', () => {
    const { channels, me, start, playing } = setup();
    const rocket = at(0, 50);
    start('barexp', rocket);
    start('pistol');
    rocket.removed = true;
    channels.update(me, 1);
    expect(playing()).toBe('pistol');
  });
});

describe('SoundChannels#hear: a tic of the game', () => {
  const world = (gamemap = 1) => ({ gamemap });

  it('starts the tic’s sounds and moves the rest', () => {
    const { out, channels, me } = setup();
    const game = { world: world(), player: { mo: me }, sounds: [{ sfx: 'posit1' as const, origin: at(-100, 0) }] };
    expect(channels.hear(game)).toEqual(['posit1']);
    expect(channels.hear({ ...game, sounds: [] })).toEqual([]);
    expect(out.log).toEqual(['0 posit1 127 33', '0 ~ 127 33', '0 ~ 127 33']);
  });

  it('a new level starts in silence, but for its own first sounds (S_Start)', () => {
    const { channels, me, playing } = setup();
    channels.hear({ world: world(), player: { mo: me }, sounds: [{ sfx: 'posit1', origin: at(0, 50) }] });
    channels.hear({ world: world(2), player: { mo: me }, sounds: [{ sfx: 'pistol', origin: null }] });
    expect(playing()).toBe('pistol');
  });

  it('with no player there’s nobody to be near: only sounds from nowhere', () => {
    const { channels } = setup();
    const sounds = [{ sfx: 'posit1' as const, origin: at(0, 50) }, { sfx: 'swtchn' as const, origin: null }];
    expect(channels.hear({ world: null, player: null, sounds })).toEqual(['swtchn']);
  });
});
