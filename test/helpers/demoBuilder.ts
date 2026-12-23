/** A demo lump's header; what's left out is a single player on MAP01 at Hurt me plenty. */
export interface DemoHeader {
  version?: number;
  skill?: number;
  episode?: number;
  map?: number;
  deathmatch?: number;
  respawn?: number;
  fast?: number;
  nomonsters?: number;
  players?: [number, number, number, number];
}

/** Builds a demo lump. Each cmd is its four bytes: forward, sideways, the top half of the turn, buttons. */
export function demoLump(cmds: readonly (readonly number[])[], h: DemoHeader = {}): Uint8Array<ArrayBuffer> {
  const flags = [h.deathmatch ?? 0, h.respawn ?? 0, h.fast ?? 0, h.nomonsters ?? 0];
  return Uint8Array.from([h.version ?? 109, h.skill ?? 2, h.episode ?? 1, h.map ?? 1, ...flags, 0, ...(h.players ?? [1, 0, 0, 0]), ...cmds.flat(), 0x80]);
}
