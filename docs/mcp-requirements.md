# MCP phase: requirements

What we're building in Lessons 59–71, and why: AI agents play the engine over MCP (the Model Context Protocol, a standard way to give an AI model tools), while a person watches. The lessons in [`CURRICULUM.md`](CURRICULUM.md) cite these numbers. The design is in [`architecture.md`](architecture.md), section 4.

Numbers marked *(tunable)* are starting values. Each lives in a config file, so changing one never means changing logic.

## Ground rules

- **G1. Core is consumed, never changed.** No lesson in this phase edits `src/core`. If one seems to need it, stop and ask.
- **G2. Modular.** Commands, view, journal, loadouts, score and wording are separate modules with small interfaces, so any one can be swapped or tuned alone.
- **G3. No Node or DOM in the agent layer.** `src/agent` runs unchanged under the MCP server and in a web page (WebMCP).
- **G4. Deterministic.** The same WAD, map, skill, loadout and inputs give the same run. Replays, the live view and the video all depend on it.

## Starting a run

- **R1.** The **user**, not the agent, picks the map and difficulty, on the control-room page. Until Lesson 65 builds it, they're set when the server is launched.
- **R2.** The game loads straight into the level. The agent never sees a title screen or menu.
- **R3.** The agent has no access to menus, cheats, or saving and loading. That includes `snapshot`/`restore`, which would let it undo its mistakes.
- **R4.** The agent starts each level with a fixed set of weapons, armour and ammo: a rule based on the map number and difficulty, with overrides for single maps. A restart gives the same set.
- **R5.** The agent gets a short briefing: what the game is, its controls, the goal, how it's scored, the voice to use, and how to save context.
- **R6.** The briefing doesn't give away what a player learns by playing: that some floors hurt, that doors need keys, that barrels explode, which monsters are dangerous, that there are secrets.

## Playing

- **P1.** The agent thinks in tics (35 a second). A command slip is a list of actions, each for a number of tics; actions can overlap, such as turning while firing.
- **P2.** A turn lasts at most **17 tics** with a monster in view, and at most **70** without *(tunable)*.
- **P3.** A turn stops early if the agent is hurt, a monster comes into view, it dies, or the level ends. The reply says why, and how many tics ran.
- **P4.** Between turns the game is paused, for as long as the agent needs.
- **P5.** On death the attempt ends. The **user** decides whether to restart; the agent can't. The user can also **abandon** an attempt while it's being played, and then decides in the same way.
- **P6.** After a death the agent can ask for what happened in earlier attempts: where it went, what hurt it, what it said and what it learned. It doesn't get the exact inputs back, because the game is deterministic and replaying them would be copying, not playing.
- **P7.** Finishing the level is success, and ends the run.

## What the agent sees

- **V1.** The standard view is compact text covering what's in the field of view: monsters and objects with distance and angle, walls and openings, floor drops and steps, ceiling heights.
- **V2.** It shows what a player could see, and no more: nothing behind walls, and nothing too dark to make out.
- **V3.** Things are described by how they look ("brown spiky creature", "green liquid"), not by engine name or effect.
- **V4.** On request: a screenshot, as the original picture or a smaller one for fewer tokens.
- **V5.** On request: a top-down map, showing only what the player has seen so far.

## Commentary

- **C1.** The agent is encouraged to give a running commentary, as an excited, slightly camp teenager discovering the game in 1993.
- **C2.** It doubles as a record of what the agent is learning: what hurts, what opened a door, what to do differently.
- **C3.** A comment can go along with a command slip, so talking doesn't cost an extra call. There's also a tool for it.
- **C4.** The user sees comments live, and overlaid on the replay and the video at the moment they were made.
- **C5.** Comments are short, and stay up long enough to read *(tunable: 140 characters, 3 seconds)*. Up to two show at once, so that each appears at its own moment. If there are more than anyone could read, some are left off the picture, so that the rest stay in step. The briefing asks for one every few turns, not every turn.

## Tokens

- **T1.** Replies are small by default. Anything big (pictures, map, long history) is only sent when asked for.
- **T2.** We store the whole run, so the agent can clear its context and carry on from one history call.
- **T3.** The briefing and the replies encourage it to clear often.

## Replay and video

- **D1.** Every attempt is recorded the way a demo is: the start and the inputs, not pictures. Our file also holds the loadout and the comments, which the original demo format has no room for.
- **D2.** The replay plays in the engine, with the comments overlaid.
- **D3.** When a level ends, the user is shown the replay with its commentary and sound, and can **download it as a video**. It opens on the title picture (`MCP-Doom.png`) for two seconds, then the game. A finished level's results and score follow, for five seconds, and it closes on the project's name and address, for three *(all tunable)*. Each melts into the next, as the original's screens do.
- **D4.** Earlier attempts, including the ones that ended in death or were abandoned, can be replayed and downloaded too.

## Score

- **S1.** On finishing, the agent gets the same figures a player does: kills, items, secrets, time and par.
- **S2.** It also gets a benchmark mark out of 100, and a score that allows for how hard the level was (S6). A run that never finishes the level scores 0.
- **S3.** Fighting counts for more than speed. Starting weights *(tunable)*:
  - **Kills, 45:** the share of the level's monsters killed.
  - **Time, 30:** all of it at par or faster, falling in a straight line to none at 6 × par. A map with no par counts as 180 seconds.
  - **Health, 25:** the health left at the exit, counting at most 100.
- **S4.** Then × 0.85 for each earlier attempt, whether it ended in death or was abandoned *(tunable)*, because the agent had its earlier attempts to learn from.
- **S5.** Only the winning attempt's figures count. Tool calls, tics and attempts are reported beside the score, not included in it.
- **S6.** The mark out of 100 says how well it played. The final score multiplies that by how hard it was *(tunable)*, as in diving:
  - **Difficulty:** × 0.5, 0.75, 1, 1.5 or 2, from the easiest to the hardest.
  - **Level:** × 1 for the first map, rising evenly to × 2 for the last. An episode counts as a whole game.

- **S7.** Each run records **who played**: the model and its effort setting. MCP doesn't say either, so the agent is asked, and the user can correct it in the control room. The user's word wins.
- **S8.** The control room has a **leaderboard**, with a row for each model at each effort: its best score, its average mark, and how many of its runs it finished. It covers the WAD in use, and can be narrowed to one map and difficulty, for a fair comparison.

*Example:* 80% of the monsters (36), twice par (24) and 60 health (15) make 75. After one death: 64. That was on the first map at difficulty 3, so the score is 64 too. On MAP10 at difficulty 4 it would be 125.

## WebMCP (exploratory)

- **W1.** The same tools, offered by a static web page to an agent in the browser, alongside the standard MCP server.
- **W2.** Everything is stored in the user's own browser. There's no server.

## Limits to know about

- **An MCP server can't clear an agent's context.** Only the program running the agent can, and the agent often can't ask it to. What we control is making a clear cheap (T2) and suggesting it (T3).
- **Models already know the game.** We can hold back tips and describe things by their looks, but can't make a model forget. The benchmark measures playing more than discovering.
- **An agent with other tools could cheat.** One with file access could read the map from the WAD, or this source code. For a fair benchmark, run it outside this repo with only these tools allowed.
- **The video takes as long as the attempt.** It's recorded from the replay as it plays, so three minutes of play take three minutes, with the tab left visible.
- **Sharing videos.** A video shows the WAD's artwork. Freedoom's licence allows sharing it; a commercial WAD's may not.
- **WebMCP is experimental.** Checked on 30 December 2026: Chrome has it behind a flag, or with an origin trial token from version 149 to 166, and plans to ship it in 162. The draft standard has since changed its shape. Lesson 71's notes have the details.
