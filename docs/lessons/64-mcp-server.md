# Lesson 64: The MCP server

**Goal:** An AI agent connects and plays.
**Branch:** lesson/64-mcp-server · **Date:** 2026-12-24

## Observable outcome

An agent connects from an MCP client and plays its first turns on Freedoom's MAP01. The commands are under **Try it**.

## In plain English

So far we've built everything a player needs, but there's no way for an outside agent to reach it. Today we open a counter with a clerk behind it. The clerk has a short menu of things you can ask for, takes a written order, and hands back a written answer. They also give each newcomer a leaflet: what this place is, and how to order. The clerk does no cooking: they only pass slips to the kitchen we've already built. And what isn't on the menu can't be had: no cheats, no undo.

## Key concepts

- **MCP** (Model Context Protocol): a standard way to offer tools to an AI model, so that any agent program can use any tool server. Like USB, for tools.
- **Tool**: a function with a name, a description and a list of inputs. The model reads the description to decide when to call it, so the wording is part of the program.
- **JSON-RPC**: calling a function by sending a line of JSON with its name and inputs, and getting a line of JSON back.
- **stdio transport**: the agent's program starts our server as a child process and talks to it through its input and output, with no network.
- **Instructions**: text the server sends once, when an agent connects. Ours is the briefing.
- **Thin adapter**: a layer that only translates. All the rules live behind it.

## The problem

In 1993 a player's input came from a keyboard, or, in a network game, from another machine: `TryRunTics` (d_net.c) didn't care which. We're adding a third source, one that can't see a screen or hold down a key. It reads and writes text, it's paid for by the word, and all it will ever know about the game is what we write down for it. So the design work here is mostly writing.

## The idea

```mermaid
sequenceDiagram
  participant A as Agent's program
  participant S as platform/mcp/server.ts
  participant T as agent/tools.ts
  participant J as Journal and run
  A->>S: starts it, and says hello
  S-->>A: the briefing
  A->>S: what tools are there?
  S-->>A: status, play, look, history
  loop until death or the exit
    A->>S: play, slip "forward 30"
    S->>T: callTool("play", ...)
    T->>J: play the slip, note what happens
    J-->>T: how it ended
    T-->>S: why it stopped, and the view
    S-->>A: text
  end
```

```mermaid
flowchart LR
  subgraph pure["src/agent: no MCP, no Node"]
    tools["tools.ts<br/>names, inputs, answers"]
    brief["config/briefing.ts"]
  end
  mcp["platform/mcp/server.ts"] --> tools
  mcp --> brief
  web["a web page<br/>(Lesson 71)"] -.-> tools
```

## Plan

- [x] The tools, knowing nothing of MCP
- [x] Mistakes come back as advice
- [x] The briefing, and what it leaves out
- [x] The server, tested with a client in the same process
- [x] The real thing: a separate process over stdio

## What we built

### `src/agent/tools.ts` (`tools.test.ts`)

The menu: four things an agent can ask for, and what it gets back.

| Tool | Inputs | Answer |
|---|---|---|
| `status` | none | the map, the difficulty, and how each attempt has gone |
| `play` | `slip` | how long the turn ran and why it stopped, then the view |
| `look` | none | the view, with no time passing |
| `history` | `attempt`, `page` (both optional) | the summary, or one attempt in detail |

Each tool is a plain object with a name, a description, its inputs and a function, and it doesn't depend on MCP. `inputSchema(tool)` turns the inputs into JSON Schema, the standard way to describe the shape of some JSON.

`callTool` never throws:

```ts
} catch (err) {
  return { text: err instanceof Error ? err.message : String(err), isError: true };
}
```

An agent's mistake is part of the conversation, not a crash. The slip errors from Lesson 60 say what to do instead (`there's no action called "jump"; use forward, back, ...`), and this is where they reach the agent. `checkInputs` checks inputs by hand for the same reason: a plain sentence helps more than a validator's report.

When an attempt is over, `play` and `look` both say so. After a death, they add that only the user can start another.

### `src/agent/config/briefing.ts` (`briefing.test.ts`)

The leaflet: sent once, when an agent connects. It covers the goal, how it's judged, the controls, how to read the view, and how to keep a small context. The list of actions and the turn limits come from the real ones, so they can't go out of date.

The test also checks what it *doesn't* say: nothing about harmful floors, keys, barrels, secrets, which creature is which, or which game this is (R6).

### `src/platform/mcp/server.ts` (`server.test.ts`)

The clerk. `openTable` sets out a run, with its journal and somewhere to keep it. `createServer` is the whole of the MCP part:

```ts
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const { text, isError } = await callTool(tools, params.name, params.arguments ?? {});
  return { content: [{ type: 'text', text }], isError };
});
```

It uses the official SDK, `@modelcontextprotocol/sdk`: the project's first runtime dependency. The journal is saved after every turn. If saving fails, the server says so on stderr and the game goes on.

The tests connect in two ways: a client in the same process, which is fast enough to play an attempt to its death, and a real child process over stdio.

### `src/platform/node/wadFile.ts` (`wadFile.test.ts`)

Finding and reading a WAD. `resolveWadPath` moved here from `tools/wad-info.ts`, since the server needs it too.

## Gotchas & vanilla quirks

- **`npm run` talks on stdout.** It prints the command before running it, and that lands in the middle of the protocol. Use `npm run --silent`.
- **stdout is the wire.** One `console.log` anywhere would do the same. Everything for people goes to stderr, and a test checks that stdout carries only JSON.
- **Tool errors are not protocol errors.** A protocol error may never be shown to the model. A result with `isError: true` is meant for it, so it can correct itself.
- **We use the SDK's lower-level `Server`,** which it marks as deprecated in favour of `McpServer`, except for advanced uses. `McpServer` wants inputs described with a schema library, and `src/agent` may import no packages. Ours are already in the form the protocol sends.
- **An agent with file access can cheat.** A coding agent started in this folder could read the WAD, the source or the journal. Start it in an empty folder, and refuse it file access outside that. The server can't enforce this.
- **One process is one run.** Reconnecting starts a new one. Choosing a map, restarting and watching come in Lesson 65.
- **An agent can't write down what it learns yet,** so `history` says "nothing noted yet". That input comes in Lesson 67, along with comments and the voice to use (part of R5).

## Original engine cross-reference

| Ours | Original |
|---|---|
| `play`: input arriving from another program | `TryRunTics`, `NetUpdate` (d_net.c) |
| `openTable`, `parseArgs` | `D_DoomMain`'s command line (`-warp`, `-skill`; d_main.c), `G_InitNew` (g_game.c) |
| `createServer`, the briefing, the tools | none |

## Try it

With Claude Code, from an empty folder, so that it can't look anything up:

```bash
mkdir -p ~/doom-player && cd ~/doom-player
claude mcp add mcp-doom -- npm run --silent --prefix /path/to/this/repo mcp -- freedoom2.wad MAP01 3
claude
```

Then ask it to play the game. The last three arguments are the WAD, the map and the difficulty from 1 to 5. Any other MCP client can start the same command. Journals go to `runs/`, or to the folder in `MCP_DOOM_RUNS`.

Two of the first turns on MAP01, played by the agent that wrote this lesson, through an MCP client script:

```
>>> play "forward 30"
ran all 30 tics

health 100, armor 0, holding pistol (also fist), bullets 50, no keys

THINGS
nothing but the room

ROOM
ceiling 96 up
left 44 to right 44: door 25-35

>>> play "use, wait 30"
ran 7 of 32 tics, then stopped: a creature came into view

health 100, armor 0, holding pistol (also fist), bullets 50, no keys

THINGS
2 x bare-chested masked man with a pistol: 660 left 35; 710 left 3
brown spiky creature: 680 right 20
3 x metal barrel: 310 left 44; 570 left 12; ...

ROOM
ceiling 96 up
left 44 to right 44: gap 48 high at 15-25, too low
```

It opened a door, and the turn stopped by itself once there were creatures to see through the gap.

## Quiz (optional)

1. Why does `src/agent/tools.ts` not depend on MCP, when MCP is the only thing that uses it today?
   <details><summary>Answer</summary>The tools are the rules of what an agent may do, and MCP is only one way to reach them. A web page (Lesson 71) can offer the same four without a second copy, and they can be tested with no protocol at all.</details>
2. Someone adds `console.log('turn done')` to the journal. All the in-memory tests pass. What happens when a real agent connects?
   <details><summary>Answer</summary>The line goes out on stdout, in the middle of the JSON messages, where the agent's program expects only the protocol. In memory there's no stdout involved, which is why there's also a test with a real child process.</details>
3. Why is a slip with a typo returned as a result with `isError: true`, instead of a protocol error?
   <details><summary>Answer</summary>So that the model reads it. It's the one who can fix the slip, and the message tells it how. A protocol error is for the program, and may never reach the model.</details>
4. Why does the briefing explain how to use a door, but not that some doors need keys?
   <details><summary>Answer</summary>A person at a keyboard is told the controls, and finds out the rest by playing. "Use" is a control. Keys are part of the puzzle, and the game itself says so when you try a locked door. Giving it away would make the benchmark measure less.</details>
5. There's no tool to restart. Why tell a dead agent so, rather than let it find that nothing works?
   <details><summary>Answer</summary>A model that gets a bare error tends to try again, and each try costs tokens. Told that the attempt is over and that only the user can start another, it can stop and report.</details>

## Further reading

- The Model Context Protocol: modelcontextprotocol.io (tools, the stdio transport).
- The TypeScript SDK: github.com/modelcontextprotocol/typescript-sdk.
- d_net.c, `TryRunTics`: where ticcmds from other machines join the game.
- `docs/mcp-requirements.md`: R3, R5, R6 and T1.
