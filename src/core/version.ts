/** Engine identity, shown in the browser shell and (later) reported by the MCP server. */
export const ENGINE_NAME = 'MCP-Doom';
export const ENGINE_VERSION = '0.0.0';

/** "MCP-Doom 0.0.0". A trivially testable pure function for the Lesson 00 smoke test. */
export function engineBanner(): string {
  return `${ENGINE_NAME} ${ENGINE_VERSION}`;
}
