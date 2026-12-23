// The state machine: moving a mobj from one state to the next. Our slice of
// p_mobj.c (P_SetMobjState, P_RemoveMobj).
import { actionFor } from './actions';
import { stateTics } from './fast';
import { S_NULL, states } from './info';
import { unsetThingPosition } from './map';
import type { Mobj } from './Mobj';

/**
 * Puts `mo` in state `statenum`: its tics and picture, then its action.
 * Our `P_SetMobjState` (p_mobj.c). Returns false if the thing was removed.
 *
 * If the state lasts 0 tics it goes straight on to the next, in the same
 * call, running each state's action in turn, until it reaches one that
 * lasts. Reaching S_NULL removes the thing (`removeMobj`).
 *
 * The action runs after the state is set, so it sees the thing already in
 * its new state, and may itself call `setMobjState` (an attack that finds
 * no target goes back to walking).
 */
export function setMobjState(mo: Mobj, statenum: number): boolean {
  let n = statenum;
  do {
    if (n === S_NULL) {
      mo.state = S_NULL;
      removeMobj(mo);
      return false;
    }
    const st = states[n]!;
    mo.state = n;
    mo.tics = stateTics(mo.world, n);
    mo.sprite = st.sprite;
    mo.frame = st.frame;
    // If the action jumps to another state itself, that inner call leaves
    // the thing in a state that lasts, so this loop stops there.
    if (st.action) actionFor(st.action)(mo);
    n = st.nextstate;
  } while (!mo.tics);
  return true;
}

/**
 * Takes `mo` out of the world: out of its sector's and block's lists, and
 * marked for the thinker list to drop on its next run. Our `P_RemoveMobj`
 * (p_mobj.c). Marking is all `P_RemoveThinker` does, so the mobj's own
 * flag is set directly.
 *
 * Vanilla stops the thing's sound here too. Ours falls silent when the
 * platform next looks and finds it `removed` (`SoundChannels#update`).
 *
 * Not built: the item respawn queue for deathmatch.
 */
export function removeMobj(mo: Mobj): void {
  unsetThingPosition(mo.level, mo);
  mo.removed = true;
}
