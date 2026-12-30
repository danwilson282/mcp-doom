// WebMCP: a web page offering tools to the browser's own agent. This is the
// second adapter over src/agent/tools.ts; the first is platform/mcp/server.ts.
// It only translates.
//
// The API isn't finished. This is the form Chrome has, up to 160 at least:
// `document.modelContext`. The draft has since moved it to
// `window.toolManager`, with other fields. When a browser follows, this file
// is the only one to change.
import { briefing } from '../../../agent/config/briefing';
import type { Host } from '../../../agent/host';
import { callTool, createTools, inputSchema } from '../../../agent/tools';

/** A tool as the browser takes it. */
export interface PageTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: object;
  /** `readOnlyHint`: it changes nothing, so there's no need to ask the user first. */
  readonly annotations: { readonly readOnlyHint: boolean };
  /** The browser doesn't check the inputs. We do, in `callTool`. */
  readonly execute: (inputs: object) => Promise<string>;
}

/** What we use of the browser's side. */
export interface ToolRegistry {
  /** Rejects if it won't have the tool. Aborting `signal` takes the tool away again. */
  registerTool(tool: PageTool, options: { signal: AbortSignal }): Promise<void>;
  /** Asks agents to wait for a page that's still getting its tools ready. From Chrome 160. */
  waitForToolsUntil?(ready: Promise<unknown>): void;
}

declare global {
  interface Document {
    /** Not there in most browsers, nor on a page that didn't come over HTTPS or from this computer. */
    readonly modelContext?: ToolRegistry;
  }
}

/** An MCP server greets each agent with the briefing. A page can't: an agent only sees its tools. So it's one of them. */
const BRIEFING: PageTool = {
  name: 'briefing',
  description: 'Read this first, before any other tool: what this game is, the goal, the controls, and how to read what you are told. Costs no game time.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true },
  execute: async () => briefing({ pictures: false }),
};

/** Tools that change nothing. `status` isn't one: it notes who's playing. */
const ONLY_LOOK: readonly string[] = ['look', 'history'];

/** Offers `host`'s tools to the browser's agent: all of them, or none. Returns how to take them back. */
export async function offerTools(browser: ToolRegistry, host: Host): Promise<() => void> {
  const tools = createTools(host).filter(({ picture }) => !picture); // an answer here is JSON, and a picture written out in that costs a fortune
  const offered = tools.map(
    (tool): PageTool => ({
      name: tool.name,
      description: tool.description,
      inputSchema: inputSchema(tool),
      annotations: { readOnlyHint: ONLY_LOOK.includes(tool.name) },
      // A mistake is an answer too: a rejection might not reach the agent in words.
      execute: async (inputs) => (await callTool(tools, tool.name, inputs)).text,
    }),
  );
  const offer = new AbortController();
  try {
    for (const tool of [BRIEFING, ...offered]) await browser.registerTool(tool, { signal: offer.signal });
  } catch (err) {
    offer.abort();
    throw err;
  }
  return () => offer.abort();
}
