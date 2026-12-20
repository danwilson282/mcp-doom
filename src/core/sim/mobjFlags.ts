// Map object flags: our slice of p_mobj.h's `mobjflag_t`, a bit set on every
// thing that says how it behaves. Only the ones built so far are here; the
// rest arrive with map objects (Lessons 35–36).

/** May step off ledges taller than 24 units. The player has it; monsters don't, so they stay on their side of a cliff. */
export const MF_DROPOFF = 0x400;
