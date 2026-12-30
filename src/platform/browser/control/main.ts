// The control room, as the MCP server's own page (platform/mcp/controlRoom.ts).
import { openRoom } from './room';
import { serverBackend } from './server';

openRoom(await serverBackend());
