// A game of the user's own, on the WAD that the MCP server's agent is
// playing (platform/mcp/controlRoom.ts). It has nothing to do with the agent's game.
import { play } from './playing';

await play(async () => {
  const answer = await fetch('/wad').catch(() => null);
  if (!answer?.ok) throw new Error('The game’s server didn’t answer. It stops when the agent’s program does.');
  return { name: 'the WAD', bytes: await answer.arrayBuffer() };
});
