// The sounds there are, and how the sim asks for one. Our sounds.c and the
// front door of s_sound.c.
//
// Core never plays anything. It leaves notes ("this sound, from here") which
// the platform collects after each tic, so the same game runs with speakers,
// in a test, or on a server.

/**
 * Every sound's name (`S_sfx`, linuxdoom-1.10's sounds.c, GPL-2.0), without
 * vanilla's `sfx_`. Not its `chgun`, which nothing uses: the chaingun plays
 * `pistol`.
 */
export const SFX_NAMES = [
  // Weapons.
  'pistol', 'shotgn', 'sgcock', 'dshtgn', 'dbopn', 'dbcls', 'dbload', 'plasma', 'bfg',
  'sawup', 'sawidl', 'sawful', 'sawhit', 'rlaunc', 'rxplod', 'firsht', 'firxpl',
  // Movers and switches.
  'pstart', 'pstop', 'doropn', 'dorcls', 'stnmov', 'swtchn', 'swtchx',
  // Pain, and pickups.
  'plpain', 'dmpain', 'popain', 'vipain', 'mnpain', 'pepain', 'slop', 'itemup', 'wpnup', 'oof', 'telept',
  // Monsters: seeing you, attacking, dying, and just being about.
  'posit1', 'posit2', 'posit3', 'bgsit1', 'bgsit2', 'sgtsit', 'cacsit', 'brssit', 'cybsit', 'spisit', 'bspsit', 'kntsit', 'vilsit', 'mansit', 'pesit',
  'sklatk', 'sgtatk', 'skepch', 'vilatk', 'claw', 'skeswg',
  'pldeth', 'pdiehi', 'podth1', 'podth2', 'podth3', 'bgdth1', 'bgdth2', 'sgtdth', 'cacdth', 'skldth', 'brsdth', 'cybdth', 'spidth', 'bspdth', 'vildth', 'kntdth', 'pedth', 'skedth',
  'posact', 'bgact', 'dmact', 'bspact', 'bspwlk', 'vilact',
  // The rest.
  'noway', 'barexp', 'punch', 'hoof', 'metal', 'tink', 'bdopn', 'bdcls', 'itmbk', 'flame', 'flamst', 'getpow',
  'bospit', 'boscub', 'bossit', 'bospn', 'bosdth', 'manatk', 'mandth', 'sssit', 'ssdth', 'keenpn', 'keendt', 'skeact', 'skesit', 'skeatk', 'radio',
] as const;

export type SfxName = (typeof SFX_NAMES)[number];

/** Somewhere a sound comes from: a thing, or the middle of a sector. It may move while the sound plays. */
export interface SoundOrigin {
  readonly x: number;
  readonly y: number;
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
