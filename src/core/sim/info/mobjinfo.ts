// The thing types: one sheet per kind of thing, saying how it starts, how
// big and tough it is, and which states it jumps to when it sees you, is
// hurt or dies. Our `mobjinfo[NUMMOBJTYPES]` (info.c) and `mobjtype_t`
// (info.h). The rows themselves are ported in mobjinfoRows.ts; this turns
// their state names into numbers.
import type { SfxName } from '../../audio/sounds';
import { MOBJINFO_ROWS } from './mobjinfoRows';
import { stateNum } from './states';

/** A thing type: `mobjinfo_t` (info.h). States are numbers into `states`. */
export interface MobjInfo {
  /** Its number (`mobjtype_t`): its index in `mobjinfo`. */
  readonly type: number;
  /** Its `mobjtype_t` name, e.g. MT_TROOP. */
  readonly name: string;
  /** The number map editors use for it in THINGS, or -1 if maps can't place it. */
  readonly doomednum: number;
  /** Where it starts. */
  readonly spawnstate: number;
  readonly spawnhealth: number;
  /** Where a monster goes on seeing a target: its walk. */
  readonly seestate: number;
  readonly seesound: SfxName | null;
  /** Tics a monster waits before its first attack. */
  readonly reactiontime: number;
  readonly attacksound: SfxName | null;
  readonly painstate: number;
  /** Out of 256: the chance a hit sends it to `painstate`. */
  readonly painchance: number;
  readonly painsound: SfxName | null;
  /** Its close attack, or S_NULL. */
  readonly meleestate: number;
  /** Its ranged attack, or S_NULL. */
  readonly missilestate: number;
  readonly deathstate: number;
  /** Its gibbed death, or S_NULL. */
  readonly xdeathstate: number;
  readonly deathsound: SfxName | null;
  /** Map units per step for monsters; fixed point per tic for missiles. */
  readonly speed: number;
  /** Half the width of its square box, fixed. */
  readonly radius: number;
  /** How tall it is, fixed. */
  readonly height: number;
  /** How hard it is to push. */
  readonly mass: number;
  /** A missile's damage factor. */
  readonly damage: number;
  /** What a monster mutters while it walks. */
  readonly activesound: SfxName | null;
  /** `MF_*` bits it starts with. */
  readonly flags: number;
  /** Where an arch-vile's resurrection sends its corpse, or S_NULL. */
  readonly raisestate: number;
}

/** `NUMMOBJTYPES` (info.h). */
export const NUMMOBJTYPES = 137;

/** Every thing type, by number. */
export const mobjinfo: readonly MobjInfo[] = MOBJINFO_ROWS.map((row, type) => ({
  ...row,
  type,
  spawnstate: stateNum(row.spawnstate),
  seestate: stateNum(row.seestate),
  painstate: stateNum(row.painstate),
  meleestate: stateNum(row.meleestate),
  missilestate: stateNum(row.missilestate),
  deathstate: stateNum(row.deathstate),
  xdeathstate: stateNum(row.xdeathstate),
  raisestate: stateNum(row.raisestate),
}));

const types = new Map(mobjinfo.map((info) => [info.name, info.type]));

/** A type's number from its `mobjtype_t` name. Throws on a name info.h doesn't have. */
export function mobjType(name: string): number {
  const n = types.get(name);
  if (n === undefined) throw new Error(`no mobj type ${name}`);
  return n;
}

/** The player's type. */
export const MT_PLAYER = 0;

const byDoomednum = new Map(mobjinfo.filter((info) => info.doomednum !== -1).map((info) => [info.doomednum, info]));

/**
 * The type a map's THINGS record means by `doomednum`, or undefined if none.
 * Vanilla's `P_SpawnMapThing` searches `mobjinfo` for it each time; this
 * looks it up.
 */
export function infoForDoomednum(doomednum: number): MobjInfo | undefined {
  return byDoomednum.get(doomednum);
}
