# Lesson 71: WebMCP

**Goal:** Find out whether an agent in the browser can play from a static page, with nothing on a server.
**Branch:** lesson/71-webmcp · **Date:** 2026-12-30

## Observable outcome
📸 A page made only of static files, with its tools registered in a real browser, and a run played through them. `npm run build:webmcp` makes the page.

## In plain English
Until now, an agent has reached our game through a program you install and start on your own computer. Today we put the whole thing in a web page: the game, the rules, the journal and the counter where the agent orders. You open the page and hand it your game file, and the agent built into your browser finds a short menu of things it can do there. Nothing is sent anywhere, and nothing needs to be running behind the page. The catch is that browsers are only just learning to do this, so we first had to find out how far they've got.

## Key concepts
- **WebMCP**: a proposed browser feature that lets a page offer tools to an agent, as an MCP server does. The page calls `registerTool` with a name, a description, the inputs and a function.
- **Static page**: files that any web host can hand out as they are, with no program running behind them.
- **Origin trial**: Chrome's way of trying out an unfinished feature on real sites. A site registers for a token, and the feature is on for that site's visitors until the trial ends.
- **IndexedDB**: a small database inside the browser, one for each site. It stays when the page is closed.
- **Adapter**: a thin layer that translates between two things. This is our second one over the same tools.

## The problem
In 1993 you got the game on floppy disks, ran an installer, and set up your sound card by hand. An MCP server is a little like that: Node, a clone of this repo, and a line of configuration. A web page needs none of it. But a page has no disk to keep runs on, can't ship a commercial WAD, and until recently had no way to tell an agent what it can do.

## The idea

```mermaid
flowchart LR
  a1["Agent's program"] -->|"MCP over stdio"| mcp["platform/mcp/server.ts"]
  a2["Browser's agent"] -->|"WebMCP"| web["platform/browser/webmcp"]
  mcp --> tools["agent/tools.ts"]
  web --> tools
  tools --> host["agent/openHost.ts"]
  host --> store{{"RunStore"}}
  store -.-> files["files in runs/"]
  store -.-> idb["IndexedDB"]
```

```mermaid
sequenceDiagram
  participant U as User
  participant P as Page
  participant B as Browser
  participant A as Browser's agent
  U->>P: picks a WAD file
  P->>B: registerTool, once for each tool
  A->>B: which tools are there?
  U->>P: picks a level
  A->>B: play "forward 30"
  B->>P: calls our function
  P->>P: runs the turn, saves it in IndexedDB
  P-->>B: text
  B-->>A: text
```

## Plan
- [x] Check the API: which browsers have it, and in what form
- [x] Move `openHost` where a page can use it
- [x] Runs, and the WAD, in IndexedDB
- [x] The WebMCP adapter: same script, same replies
- [x] The page, and its static build
- [x] The real thing: a static build in a real browser, across a reload

## What we built

### The check (nothing to commit but the answer)

As of 30 December 2026:

| Question | Answer |
|---|---|
| Can we use it today? | Yes, in Chrome, behind a flag or with an origin trial token. We ran it in Chrome 159 and Chromium 160. |
| Until when? | The trial runs from Chrome 149 to 166. Chrome's plan is to ship it to everyone in 162. |
| Other browsers? | Mozilla's position is positive. WebKit, which makes Safari, opposes it. |
| Is it settled? | No. Chrome has `document.modelContext`. In the draft of the standard, that became `window.toolManager` on 23 December, with other fields. |

That was enough to be worth building, with everything that may change kept in one file.

### `src/agent/openHost.ts` (`openHost.test.ts`)

Lays the table for a game: the level, the journal, and somewhere to keep the run. It used to be in the MCP server's file, but nothing in it needs Node, so a web page can call the very same function. No game rule was written twice for this lesson.

### `src/platform/browser/webmcp/webmcp.ts` (`webmcp.test.ts`)

The counter, web version. It takes the list of tools the MCP server uses and hands each one to the browser:

```ts
execute: async (inputs) => (await callTool(tools, tool.name, inputs)).text,
```

Two things differ from MCP:

- **The briefing is a tool.** An MCP server greets each agent with it. A page has no greeting, so the first tool is called `briefing`, and its description says to read it first.
- **No pictures.** A tool's answer here is JSON, which can't hold a picture except written out as text, and an agent would pay for every character. So `screenshot` and `map` aren't offered, and this briefing doesn't mention them. A new `picture` mark in `tools.ts` says which tools those are.

One `AbortController` covers all the tools. Aborting it takes them back, which is what happens when the user picks another WAD, or if the browser refuses one of them.

### `src/platform/browser/webmcp/database.ts`, `runStore.ts`, `savedWad.ts` (`runStore.test.ts`, `savedWad.test.ts`)

The filing cabinet. `BrowserRunStore` keeps runs in IndexedDB, and passes the same tests as the store that writes files (`test/helpers/runStoreContract.ts`). `savedWad.ts` keeps the last WAD, so the user picks it only once.

`transact` is the part that matters: the changes in one save all happen, or none do.

```ts
const result = await work((name) => transaction.objectStore(name));
await finished; // the browser says it's safely down
```

If half a turn could be saved, the next save would add the same events again.

### `src/platform/browser/webmcp/index.html`, `main.ts` (`e2e/webmcp.spec.ts`)

The page. It adds two things to the control room: picking a WAD, and offering the tools. As there, the user watches a second copy of the game, which plays the inputs at normal speed. The agent's own copy finishes a turn in milliseconds.

`control/words.ts` (`words.test.ts`) has a few of the sentences the panel says.

### `control/room.ts`, `control/backend.ts`, `webmcp/local.ts` (added after the lesson; `local.test.ts`)

Replays, videos and a leaderboard, with no server. The control room could already do all three, but it asked its server for everything. Now it asks a `Backend`, a short list of things it needs, and there are two:

| | Control room (`control/server.ts`) | Static page (`webmcp/local.ts`) |
|---|---|---|
| What's happening | the server's event stream | the host, on the same page |
| Recordings, results, leaderboard | `fetch` | IndexedDB |
| Start, abandon, restart | `fetch` | the host |

The videos aren't stored. A recording is only the inputs, so it's small, and the video is filmed again whenever someone watches it.

![The leaderboard, from the runs in this browser](img/71-leaderboard.png)

### `src/platform/browser/webmcp/instructions.html` (added after the lesson)

How a visitor connects an agent, with the commands to copy. It's a second page in the same build, linked from the panel, and opens in a tab of its own, as leaving the game's page ends the game.

### `src/platform/browser/play/`, `webmcp/play.html` (added after the lesson; `playing.test.ts`)

**Play it yourself**, on the control room and the static page. It's the page we've used to build the engine, `src/platform/browser/main.ts`, without the debug keys and overlays. The two differ only in where the WAD comes from: the MCP server (`/wad`), or the browser's storage.

The keys are the original's plus W A S D, and Enter to fire as well as Ctrl, because on a Mac Ctrl with an arrow changes desktop. Ctrl+W, which is firing while walking, closes the tab on Windows and Linux. A page can't stop that, but the browser asks first.

![A game of the user's own](img/71-play.png)

### `vite.webmcp.config.ts`

Turns the page into files in `dist/webmcp`: 2.5 MB with no WAD, of which 2 MB is the title picture that opens each video.

### `tools/hosted-wads.ts`, `src/platform/browser/webmcp/hostedWads.ts` (added after the lesson; `hosted-wads.test.ts`, `hostedWads.test.ts`)

A shelf of WADs that the site itself offers. The build copies what's in `dist/wads`, and only that. A page can't ask a static site what's in a folder, so the build also writes it a list, `wads/index.json`. The page makes a button for each.

![A site that offers a WAD, beside the user's own](img/71-hosted-wad.png)

## Gotchas & vanilla quirks
- **The tests don't use an AI model.** They call the tools through the browser's own API, `getTools` and `executeTool`. Claude Code can play it too, through Chrome DevTools MCP (see **Try it**), but we haven't compared how well it plays here and over plain MCP.
- **A reload ends the attempt.** The run, its recording and its journal are kept, but the page starts with no game. The recording has every input, so carrying on would be possible.
- **It will need a change.** When Chrome moves to `window.toolManager`, the page will say the browser doesn't have WebMCP until `webmcp.ts` is updated.
- **Some answers are longer than Chrome suggests.** Its advice is at most 1,500 characters. The briefing is about 3,200, and a long `history` can be 2,500. Nothing cut them short in our tests, but an agent might.
- **Opening the file by double-clicking won't work.** Browsers don't load a page's modules from `file://`. It needs a web host, or a local one.
- **The browser can throw the data away.** Clearing a site's data deletes its runs, and a browser short of space may do it by itself.
- **A click can come too early.** The first version saved the WAD before accepting any other click, and showed **Start** meanwhile, so it was ignored. The end-to-end test found it.
- **An agent with other powers could cheat,** as always. One that can run scripts on the page could read the level.

## Original engine cross-reference
| Ours | Original |
|---|---|
| Picking a WAD file | `IdentifyVersion` (d_main.c): looks for known WAD files in a folder |
| `BrowserRunStore` | `M_WriteFile`, `M_ReadFile` (m_misc.c), as used by saved games |
| `offerTools` | none |

## Try it

```bash
npm run build:webmcp
npx vite preview --config vite.webmcp.config.ts
```

Then, in Chrome 149 or later:

1. Open `chrome://flags/#enable-webmcp-testing`, turn it on, and restart Chrome. (That's what Chrome's docs say. Our tests start the browser with `--enable-blink-features=WebMCP` instead.)
2. Open the address that `vite preview` printed, and pick `wads/freedoom2.wad`.
3. Pick a level and press **Start**.
4. Play the agent yourself, in DevTools' console:

```js
const tools = await document.modelContext.getTools();
const ask = (name, inputs = {}) => document.modelContext.executeTool(tools.find((t) => t.name === name), inputs);
await ask('play', { slip: 'forward 30', say: 'Here we go!' });
```

For a real agent, use Claude Code with Chrome DevTools MCP, Google's server that lets an agent drive Chrome. It can call a page's WebMCP tools. With `vite preview` still running:

```bash
mkdir -p ~/doom-web && cd ~/doom-web
claude mcp add chrome -- npx -y chrome-devtools-mcp@latest --categoryExperimentalWebmcp --chromeArg=--enable-blink-features=WebMCP
claude --disallowedTools "mcp__chrome__evaluate_script"
```

Ask it to open the page, then pick the WAD and the level yourself in the Chrome window it opens. We called `briefing`, `look` and `play` this way from a script. `evaluate_script` is off because it could read the level out of the page.

![The static page after the test's script: the agent's game, and what it last did](img/71-webmcp.png)

**To put it on the web,** copy `dist/webmcp` to any host with HTTPS, such as GitHub Pages. Visitors without the flag need you to [join the origin trial](https://developer.chrome.com/origintrials/#/register_trial/4163014905550602241) and add its token to the page, in `<meta http-equiv="origin-trial" content="...">`.

## Quiz (optional)
1. Adding a whole second way for agents to connect took no change to the game's rules. What made that possible?
   <details><summary>Answer</summary>The rules never depended on how an agent connects. `src/agent` may import no Node, DOM or MCP code, so the tools, the journal and the host already ran anywhere. Each adapter only translates.</details>
2. Why is the briefing a tool here, when an MCP agent gets it without asking? What's the risk?
   <details><summary>Answer</summary>WebMCP has no message for when an agent arrives: it sees a list of tools and nothing else. The risk is that an agent doesn't call it, and plays without knowing the controls. All we can do is say so in the tool's description.</details>
3. A mistake in a slip comes back as an ordinary answer, not as an error. Why?
   <details><summary>Answer</summary>The agent is the one who can fix it, so it has to read the words. A failed call goes to the program around the agent, which may only tell it that something went wrong.</details>
4. The page saves after each turn. What could go wrong if the journal's events were saved one by one, with no transaction?
   <details><summary>Answer</summary>If the browser failed halfway, some events would be there and some not. The saver thinks nothing was saved and sends them all again, so the first ones would be in the journal twice.</details>
5. Why does the page make the user pick a WAD, when it could have come with one?
   <details><summary>Answer</summary>A commercial WAD can't be given away. Freedoom could be, with its licence, but it's 28 MB against the page's 2.5, and everyone would download it. The user's own file also never leaves their computer.</details>

## Further reading
- [WebMCP](https://developer.chrome.com/docs/ai/webmcp), Chrome's documentation, and its [list of changes](https://developer.chrome.com/docs/ai/webmcp/updates)
- [The draft standard](https://webmachinelearning.github.io/webmcp/), and [its status in Chrome](https://chromestatus.com/feature/5117755740913664)
- [Using IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB), MDN
