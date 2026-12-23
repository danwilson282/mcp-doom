// Which map follows which: the part of G_DoCompleted (g_game.c) that sets
// `wminfo.next`. Vanilla works with an episode and a map number and knows
// which game it is (`gamemode`); we read all three off the map's name.

/** Where a Doom 2 style WAD's two secret exits lead, by map number. */
const SECRET_MAPS: Readonly<Record<number, number>> = { 15: 31, 31: 32 };
/** The map each episode's M9 comes back to, by episode: the one after the map its secret exit is usually on. */
const AFTER_M9: Readonly<Record<number, number>> = { 1: 4, 2: 6, 3: 7, 4: 3 };

const mapName = (n: number): string => `MAP${String(n).padStart(2, '0')}`;

/** The map's number (`gamemap`): 1–32 for MAPxx, the y of ExMy, 0 for anything else. */
export function mapNumber(map: string): number {
  return Number(/^(?:MAP|E\dM)(\d+)$/.exec(map)?.[1] ?? 0);
}

/**
 * The map after `map`, leaving by its `secret` exit or a normal one, or
 * null if that was the end of the game or the episode (MAP30, ExM8).
 *
 * MAPxx: one more each time. MAP15's secret exit goes to MAP31, whose own
 * goes to MAP32; both come back to MAP16.
 *
 * ExMy: one more each time. Any secret exit goes to M9, which comes back
 * to a map that depends on the episode.
 *
 * A secret exit on any other MAPxx counts as a normal one. (VANILLA QUIRK:
 * there it leaves `wminfo.next` as it was, so you'd replay an earlier map.
 * Not reproduced.)
 */
export function nextMap(map: string, secret: boolean): string | null {
  const n = mapNumber(map);
  const episode = /^E(\d)M/.exec(map)?.[1];
  if (episode) {
    if (n === 8) return null;
    if (secret) return `E${episode}M9`;
    return `E${episode}M${n === 9 ? (AFTER_M9[Number(episode)] ?? 1) : n + 1}`;
  }
  if (secret && SECRET_MAPS[n]) return mapName(SECRET_MAPS[n]);
  if (n === 31 || n === 32) return mapName(16);
  return n === 30 || n === 0 ? null : mapName(n + 1);
}

/** Whether `map` ends its episode with no intermission: ExM8 goes straight to the finale (`ga_victory`). */
export const endsEpisode = (map: string): boolean => /^E\dM8$/.test(map);
