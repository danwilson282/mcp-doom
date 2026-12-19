// The ticcmd: one tic's worth of player input. Our d_ticcmd.h.
//
// The sim never looks at a keyboard. Every tic it's handed one of these, and
// that's all it knows about what the player wants. A keyboard, a demo file, a
// network peer and (later) an MCP agent all just produce TicCmds.

/**
 * One tic of input (`ticcmd_t`). Units are vanilla's:
 * - `forwardmove`, `sidemove`: signed bytes, -128…127 (positive = forward, right).
 *   Walking is 25 (0x19), running 50 (0x32).
 * - `angleturn`: a signed 16-bit turn, the top half of a BAM angle (positive =
 *   turn left, counterclockwise). Lesson 15 shifts it up by 16 to apply it.
 * - `buttons`: a bit set of `BT_*` flags.
 *
 * Vanilla also carries `consistancy` (a netgame desync check) and `chatchar`;
 * we have no netgame or chat, so they're left out.
 */
export interface TicCmd {
  forwardmove: number;
  sidemove: number;
  angleturn: number;
  buttons: number;
}

/** Fire the current weapon (`buttoncode_t`, d_event.h). */
export const BT_ATTACK = 1;
/** Use a line: open a door, press a switch. */
export const BT_USE = 2;

/** A cmd that does nothing: what a tic gets when no key is held. */
export function emptyTicCmd(): TicCmd {
  return { forwardmove: 0, sidemove: 0, angleturn: 0, buttons: 0 };
}
