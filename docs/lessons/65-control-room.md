# Lesson 65: The control room

**Goal:** A local page where you choose the map and difficulty, watch the agent live, and decide on restarts.
**Branch:** lesson/65-control-room · **Date:** 2026-12-24

## Observable outcome

📸 The control room during a run: the game, and the agent's status beside it. The commands are under **Try it**.

## In plain English

Think of the gallery above a snooker table. The player at the table is the agent, and you sit in the gallery: you choose the table, watch every shot, and decide whether a player who has lost gets another go. Nobody films the match, though. The table calls out each shot, and an identical table in the gallery plays it again. Without the gallery, a run happens in the dark: you'd only hear about it afterwards, from the player.

## Key concepts

- **Sending inputs, not video**: the page gets the agent's ticcmds and runs its own copy of the game. The same inputs give the same game, so it shows the same thing.
- **Server-sent events (SSE)**: one long web request that the server keeps writing to. The browser reads each message as it arrives, and reconnects by itself.
- **Catching up**: a page opened late is given every input so far, and plays them at once without drawing.
- **Playback queue**: a turn arrives all at once, but is shown at 35 tics a second, while the agent thinks about the next.
- **Long poll**: a request that isn't answered until there's something to say. It's how the agent waits for you.
- **Localhost only**: the server answers this computer, and no other.

## The problem

In 1993 four players shared a game over a modem that carried a couple of kilobytes a second. A single 320×200 picture is 64,000 bytes, so sending the screen was out of the question. d_net.c sent each player's ticcmds instead, a few bytes a tic, and every machine worked out the same game for itself. We have the bandwidth now, but the idea still pays: no video to encode, a sharp picture, and the same messages will later make the replay.

## The idea

```mermaid
sequenceDiagram
  participant A as Agent
  participant S as MCP server and host
  participant P as Control room page
  P->>S: GET /events (stays open)
  S-->>P: the maps, and the attempt so far
  A->>S: status
  Note over S: holds the answer while it's your move
  P->>S: POST /start (MAP01, difficulty 3)
  S-->>P: attempt 1 begins
  S-->>A: MAP01, attempt 1 playing
  loop each turn
    A->>S: play a slip
    S-->>A: the view
    S-->>P: the same ticcmds, and the sim's hash
    P->>P: play them at 35 a second, compare the hash
  end
  Note over A,S: the agent dies, and asks for status
  P->>S: POST /restart
  S-->>A: attempt 2 playing
```

```mermaid
stateDiagram-v2
  [*] --> choosing
  choosing --> playing: you pick a map and difficulty
  playing --> died
  playing --> completed: the exit
  died --> playing: you allow another attempt
  died --> playing: you pick another map
  completed --> playing: you pick another map
```

## Plan

- [x] The host: whose move it is, and telling anyone who watches
- [x] The tools: the agent is told it's waiting for you, and can wait
- [x] Playback: the page's copy of the game keeps in step
- [x] The web server: events out, decisions in, this computer only
- [x] The page, with a scripted agent playing

## What we built

### `src/agent/host.ts` (`host.test.ts`)

The referee: it knows whose move it is. `start` and `restart` are the user's, `play` is the agent's, and each refuses when it isn't their turn. It's in `src/agent` because the rules are the same whoever provides the web page.

Anyone can `watch`. They hear two kinds of message:

```ts
| { type: 'attempt'; start: Snapshot; attempts }          // a start, and every input since
| { type: 'turn'; slip; result; cmds; hash; attempts }    // the inputs that ran, and the sim's hash after them
```

The first is Lesson 58's `Snapshot`, unchanged: a start plus inputs. That's why catching up needed no code of its own.

`wait` is how the agent waits for you. This folder may not use a clock, so whoever has one passes in `hold`, which decides when to give up.

### `src/agent/tools.ts` (`tools.test.ts`), `src/agent/config/briefing.ts`

The tools now sit on a `Host`. Before a game, and after a death, they say that it's the user's move, where the control room is, and to call `status`. That call isn't answered until you decide, or for 45 seconds. So the agent notices your click without you going back to its window, and one quiet call replaces dozens.

### `src/platform/mcp/controlRoom.ts` (`controlRoom.test.ts`)

The web server, on Node's own `http`: the page, the WAD, a stream of events, and two decisions.

```ts
send({ type: 'hello', maps });
req.once('close', host.watch(send)); // nothing can happen in between: this all runs in one go
```

`watch` sends the attempt so far and signs up for the rest in one step, so no turn can fall down the gap between them.

Vite turns our TypeScript into something a browser can run. It only starts when a page first asks, so an agent never waits for it.

### `src/platform/browser/control/live.ts` (`live.test.ts`)

The table in the gallery: a queue of inputs, played a tic at a time on a game of its own. After each turn it compares its hash with the agent's, and says so on the page if they differ.

A turn's result goes into the queue *behind* its inputs. So the page never says "died" before you've seen it happen, and the restart button appears only then.

`tempo` plays faster the further behind it is: normal speed up to 3 seconds, double after that, and so on.

### `src/platform/browser/control/main.ts`, `index.html` (`e2e/control-room.spec.ts`)

The page: the canvas, the panel and the buttons. The end-to-end test starts the real MCP server with a scripted agent. It picks a map, compares the picture with a game of its own, opens a second page late, then watches a death and allows another attempt.

### `src/platform/mcp/server.ts` (`server.test.ts`)

`openTable` became `openHost`. The map on the command line is now optional: leave it out, and you pick one on the page.

### Abandoning an attempt (added after Lesson 70)

A death isn't the only way an attempt can go wrong: an agent can walk in circles for an hour. **Abandon this attempt** ends it, after asking if you're sure. The game itself has no such idea, so it's the run that remembers (`Run#abandon`), and the agent is told at its next call. After that it's the same as a death: you decide what's next.

![The control room asking whether to abandon the attempt](img/65-abandon.png)

## Gotchas & vanilla quirks

- **Localhost isn't private by itself.** Any website open in your browser can send requests to your own computer. So the server refuses requests from another site's page, posts that aren't JSON, and requests that call it by any name but its own. That last one stops a trick called DNS rebinding, where a site points its own name at your computer.
- **The server has to be told to quit.** Before, it stopped when the agent's program closed stdin, as nothing else kept it running. A web server does, so now we close it on `end`.
- **The page is behind the agent, on purpose.** The agent already knows how its turn ended while you're watching it.
- **A hidden tab stops drawing.** Browsers don't run `requestAnimationFrame` there. When you come back, `tempo` catches up.
- **The inputs mustn't reach the agent** (P6: replaying them would be copying). The tools never return them, but an agent that can run `curl` could read `/events`, or press your buttons. The advice from Lesson 64 stands: only give it these tools.
- **No sound yet.** The live view is silent. The curriculum brings sound in with the video (Lesson 68).
- **After the level is finished, the agent stops asking.** You can start another run on the page, but you'll need to tell the agent to carry on.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `Host#play` telling watchers the ticcmds | `NetUpdate`, `HSendPacket` (d_net.c) |
| `LiveView#tick` | `TryRunTics` (d_net.c) |
| The hash after each turn | `consistancy`, checked in `G_Ticker` (g_game.c): "consistency failure" |
| `tempo` | `TryRunTics` running several tics when it's behind |
| Catching up from the start | none: a 1993 netgame couldn't be joined late |

## Try it

From an empty folder. Leave out the map, and you'll choose it on the page:

```bash
claude mcp add mcp-doom -- npm run --silent --prefix /path/to/this/repo mcp -- freedoom2.wad
claude
```

Tell the agent to play, then open **http://localhost:1993**. If that port is taken, the server uses another, and the agent will tell you which. `MCP_DOOM_PORT` sets a different one.

![The control room during a run: the agent's game, and its status beside it](img/65-control-room.png)

After a death, the decision is yours:

![The agent has died: a button gives it another attempt, or you can start a new run](img/65-died.png)

## Quiz (optional)

1. The page never receives a single pixel from the server. How can its picture be exactly the agent's?
   <details><summary>Answer</summary>The sim is deterministic: the same WAD, start and inputs always give the same state, and the renderer always draws the same state the same way. So the page gets the start and the inputs, and works out the rest.</details>
2. The server sends a hash after each turn. If the page's copy always comes out the same, why bother?
   <details><summary>Answer</summary>To find out when it doesn't. A different version of the code or one float in the sim would make the two drift apart, and the page would go on showing a believable game that never happened. The original checked for the same reason.</details>
3. Why does a turn's result go into the queue behind its inputs, when it arrives at the same time?
   <details><summary>Answer</summary>The page shows the past: the agent's turn is already over. If the result were shown at once, the page would say "died" two seconds before you saw it, and offer a restart in the middle of the action.</details>
4. Why does `status` wait up to 45 seconds instead of answering "not yet" at once?
   <details><summary>Answer</summary>Each call costs the agent tokens. Answering at once, it might ask dozens of times a minute, or give up. It can't wait for ever either: programs that call tools often give up after about 60 seconds.</details>
5. The server only listens on this computer. Why check where a request comes from as well?
   <details><summary>Answer</summary>Your browser is on this computer, and it runs pages from everywhere. Without the check, any site you have open could start or restart a run.</details>

## Further reading

- d_net.c, `TryRunTics` and `NetUpdate`; g_game.c, `G_Ticker` (the consistency check).
- MDN: *Using server-sent events*; *Same-origin policy*.
- Fabien Sanglard, *Game Engine Black Book: DOOM*, on networking.
- `docs/mcp-requirements.md`: R1, P5, P6.
