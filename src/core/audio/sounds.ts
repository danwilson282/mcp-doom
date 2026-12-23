// The sounds there are, and how the sim asks for one. Our sounds.c and the
// front door of s_sound.c.
//
// Core never plays anything. It leaves notes ("this sound, from here") which
// the platform collects after each tic, so the same game runs with speakers,
// in a test, or on a server.

/**
 * Every sound there is, and how much it matters when there are too many to
 * play: a *lower* number matters more. A boss's death is 32, a gun 64, a
 * monster's mutter 120. `S_sfx` (linuxdoom-1.10's sounds.c, Copyright (C)
 * 1993-1996 id Software, Inc., GPL-2.0), without vanilla's `sfx_`. Not its
 * `chgun`, which nothing uses: the chaingun plays `pistol`.
 */
export const SFX_PRIORITY = {
  // Weapons.
  pistol: 64, shotgn: 64, sgcock: 64, dshtgn: 64, dbopn: 64, dbcls: 64, dbload: 64, plasma: 64, bfg: 64,
  sawup: 64, sawidl: 118, sawful: 64, sawhit: 64, rlaunc: 64, rxplod: 70, firsht: 70, firxpl: 70,
  // Movers and switches.
  pstart: 100, pstop: 100, doropn: 100, dorcls: 100, stnmov: 119, swtchn: 78, swtchx: 78,
  // Pain, and pickups.
  plpain: 96, dmpain: 96, popain: 96, vipain: 96, mnpain: 96, pepain: 96, slop: 78, itemup: 78, wpnup: 78, oof: 96, telept: 32,
  // Monsters: seeing you, attacking, dying, and just being about.
  posit1: 98, posit2: 98, posit3: 98, bgsit1: 98, bgsit2: 98, sgtsit: 98, cacsit: 98, brssit: 94, cybsit: 92, spisit: 90, bspsit: 90, kntsit: 90, vilsit: 90, mansit: 90, pesit: 90,
  sklatk: 70, sgtatk: 70, skepch: 70, vilatk: 70, claw: 70, skeswg: 70,
  pldeth: 32, pdiehi: 32, podth1: 70, podth2: 70, podth3: 70, bgdth1: 70, bgdth2: 70, sgtdth: 70, cacdth: 70, skldth: 70, brsdth: 32, cybdth: 32, spidth: 32, bspdth: 32, vildth: 32, kntdth: 32, pedth: 32, skedth: 32,
  posact: 120, bgact: 120, dmact: 120, bspact: 100, bspwlk: 100, vilact: 100,
  // The rest.
  noway: 78, barexp: 60, punch: 64, hoof: 70, metal: 70, tink: 60, bdopn: 100, bdcls: 100, itmbk: 100, flame: 32, flamst: 32, getpow: 60,
  bospit: 70, boscub: 70, bossit: 70, bospn: 70, bosdth: 70, manatk: 70, mandth: 70, sssit: 70, ssdth: 70, keenpn: 70, keendt: 70, skeact: 70, skesit: 70, skeatk: 70, radio: 60,
} as const satisfies Record<string, number>;

export type SfxName = keyof typeof SFX_PRIORITY;

export const SFX_NAMES = Object.keys(SFX_PRIORITY) as readonly SfxName[]; // Object.keys only says string

/** Somewhere a sound comes from: a thing, or the middle of a sector. It may move while the sound plays. */
export interface SoundOrigin {
  readonly x: number;
  readonly y: number;
  /** A thing that's gone from the level: it makes no more noise. */
  readonly removed?: boolean;
}

/** A sound the sim wants played. */
export interface SoundEvent {
  readonly sfx: SfxName;
  /** Where from, or null for a sound in your own head: a pickup's chime, a locked door's grunt. */
  readonly origin: SoundOrigin | null;
}

/** Asks for a sound. Our `S_StartSound` (s_sound.c), as far as the sim is concerned. */
export function startSound(world: { readonly sounds: SoundEvent[] }, origin: SoundOrigin | null, sfx: SfxName): void {
  world.sounds.push({ sfx, origin });
}
