/// <reference types="vite/client" />
// The test hook: a small object on `window` that lets Playwright (and you, in
// the devtools console) drive the engine and read its state. Dev/test builds
// only. Later lessons add map loading, player placement and stepping tics.
import type { WadType } from '../../core/wad';

/** What the shell knows about the WAD it loaded. */
export interface WadSummary {
  name: string;
  type: WadType;
  lumps: number;
  maps: string[];
}

export interface McpDoomDebugHook {
  /** Resolves once the first frame is on screen and the startup WAD load has finished (or failed). */
  whenReady(): Promise<void>;
  /** FNV-1a of the current framebuffer's palette indices (see Framebuffer#hash). */
  framebufferHash(): number;
  /** The loaded WAD, or null if none is loaded. */
  wad(): WadSummary | null;
}

declare global {
  interface Window {
    __mcpDoom?: McpDoomDebugHook;
  }
}

export function installDebugHook(hook: McpDoomDebugHook): void {
  if (import.meta.env.DEV) window.__mcpDoom = hook;
}
