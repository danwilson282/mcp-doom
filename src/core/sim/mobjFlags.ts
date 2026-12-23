// Map object flags: our slice of p_mobj.h's `mobjflag_t`, a bit set on every
// thing that says how it behaves. Only the ones `mobjinfo` starts things with
// and the ones built so far are here; the rest arrive with the
// behaviour that reads them.

/** Can be picked up (items, keys, power-ups): touching it calls the pickup code (`touchSpecialThing`). */
export const MF_SPECIAL = 0x1;
/** Blocks other things (monsters, pillars, barrels, lamps). */
export const MF_SOLID = 0x2;
/** Can be hurt (monsters, barrels). */
export const MF_SHOOTABLE = 0x4;
/** Not linked into a sector's thing list, so never drawn (teleport destinations). */
export const MF_NOSECTOR = 0x8;
/** Not linked into the blockmap, so nothing bumps into it (pools of blood, teleport destinations). */
export const MF_NOBLOCKMAP = 0x10;
/** A deaf monster: it waits until it sees you, ignoring noise. Set from the map thing's MTF_AMBUSH. */
export const MF_AMBUSH = 0x20;
/**
 * Just attacked: a monster that attacked last tic doesn't attack again at
 * once (`A_Chase`). The chainsaw sets it on the player too, where
 * nothing reads it.
 */
export const MF_JUSTATTACKED = 0x40;
/** Just hurt: a monster hit this tic fights back at once (Lesson 46). Set by `damageMobj` when it flinches. */
export const MF_JUSTHIT = 0x80;
/** Spawns hanging from the ceiling instead of standing on the floor. */
export const MF_SPAWNCEILING = 0x100;
/** Gravity doesn't pull it down (hanging things, flying monsters). */
export const MF_NOGRAVITY = 0x200;
/** May step off ledges taller than 24 units. The player has it; monsters don't, so they stay on their side of a cliff. */
export const MF_DROPOFF = 0x400;
/** Picks up the items it touches: the player. */
export const MF_PICKUP = 0x800;
/** Passes through walls and things: the boss brain's spawn cubes (MT_SPAWNSHOT) fly through the scenery. */
export const MF_NOCLIP = 0x1000;
/** Flies: can move up and down on its own (cacodemons, lost souls, pain elementals). */
export const MF_FLOAT = 0x4000;
/** A projectile: explodes on whatever it hits instead of being blocked (Lesson 43). */
export const MF_MISSILE = 0x10000;
/** Dropped by a dying monster (a zombieman's clip), not placed by the map: a crusher deletes it. */
export const MF_DROPPED = 0x20000;
/** Drawn as a shimmering smudge: the spectre. */
export const MF_SHADOW = 0x40000;
/** Bullets raise sparks, not blood (the lost soul). */
export const MF_NOBLOOD = 0x80000;
/** A dead body: falls off ledges, slides, isn't shootable any more. */
export const MF_CORPSE = 0x100000;
/** A floating monster rising or sinking to clear a step (`move`): its height is left alone while it does. */
export const MF_INFLOAT = 0x200000;
/** Counts towards the level's kill percentage. */
export const MF_COUNTKILL = 0x400000;
/** Counts towards the level's item percentage. */
export const MF_COUNTITEM = 0x800000;
/** A charging lost soul (`A_SkullAttack`): it flies without friction and slams into what it hits; being hit stops it dead. */
export const MF_SKULLFLY = 0x1000000;
/** Not spawned in deathmatch (keys). */
export const MF_NOTDMATCH = 0x2000000;
