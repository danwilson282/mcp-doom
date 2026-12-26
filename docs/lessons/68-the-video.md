# Lesson 68: The video

**Goal:** When a level ends, show the user the replay, and let them download it as a video.
**Branch:** lesson/68-the-video · **Date:** 2026-12-24

## Observable outcome

📸 The end-of-level screen, and a video file you can open outside the browser: `npx playwright test video`, or let an agent finish a level.

## In plain English

A score sheet is enough to play a chess game again, but it's no use to a friend who hasn't got the set. They need a film. So when the agent finishes a level, the page plays the attempt back, with its commentary and its sound, and films it as it goes. At the end there's a button to download the film, as an ordinary video file.

## Key concepts

- **Media stream**: picture and sound as they happen, for something else in the page to use. A canvas can give one (`captureStream`), and so can WebAudio.
- **`MediaRecorder`**: the browser's own video recorder. It takes a stream and hands back a compressed file.
- **Codec and container**: how the picture or sound is compressed, and the kind of file that holds the two together. MP4 and WebM are containers.
- **Real time**: the recorder films what happens, as it happens. It can't be hurried.
- **Tall pixels**: the original's 320×200 picture filled a 4:3 screen, so each pixel was a fifth taller than it was wide.

## The problem

In 1993, filming a game meant pointing a camera at the monitor. A second of play is 2 MB of pixels, and a 486 had nothing to spare for squeezing them while it played. A browser can do both. But a video has no palette, no 4:3 monitor and no sound card, so we have to put in what those used to do.

## The idea

```mermaid
flowchart LR
  rec["recording"] --> game["the game, replayed"]
  game --> canvas["canvas, 320×200<br/>with captions"]
  game --> mix["WebAudio<br/>sounds and music, mixed"]
  canvas --> screen["your screen"]
  mix --> speakers["your speakers"]
  canvas --> big["bigger canvas, 960×720"]
  big -- captureStream --> mr["MediaRecorder"]
  mix -- MediaStreamDestination --> mr
  mr --> file["MP4 or WebM"]
```

```mermaid
stateDiagram-v2
  [*] --> playing: a level ends, or you pick an attempt
  playing --> waiting: the tab is hidden
  waiting --> playing: it's back
  playing --> lingering: the last input
  lingering --> over: the last words have been read
  over --> [*]: download
```

## Plan

- [x] Which format, and what to call the file
- [x] The replay's sound, to the speakers and the recorder
- [x] The recorder
- [x] When a replay stops
- [x] The end-of-level screen

## What we built

### `src/platform/browser/control/video.ts` (`video.test.ts`)

The camera. It copies the game's canvas onto a bigger one, and hands that and the sound to the browser's recorder.

```ts
export const VIDEO_WIDTH = SCREENWIDTH * 3;         // 960
export const VIDEO_HEIGHT = (VIDEO_WIDTH * 3) / 4;  // 720
```

Three across and 3.6 down gives back the tall pixels, though some rows are 3 high and some 4. It's big enough to keep captions sharp once the video is compressed, and small enough not to waste bytes.

`pickFormat` asks the browser what it can make, best first: an MP4 that opens nearly anywhere, or else a WebM. If it can't make either, the replay still plays, with no download.

### `src/platform/browser/control/sound.ts` (`sound.test.ts`)

A replay's sound, from the same sound and music players as the game's own page. Everything goes into one mix, and the mix goes to two places: your speakers and the recorder. `SoundPlayer` (`src/platform/browser/audio.ts`) can now be told where to send its sound.

It loads the music synth *before* the replay starts, so the film has its music from the first moment. Its unit test uses a stand-in for WebAudio; the browser spec checks that the film can really be heard.

### `src/platform/browser/control/replay.ts` (`replay.test.ts`)

One showing. It keeps the game, the sound and the film in step, and decides when it's over: the last input has run, two seconds have passed, and the last caption has gone.

### `src/platform/browser/control/main.ts`, `index.html` (`e2e/video.spec.ts`)

The end-of-level screen. When the agent finishes, the replay starts by itself. When it's over, there's a button to download the video and another to watch again. Any earlier attempt you pick from the list is filmed the same way, deaths included.

The browser test makes a tiny level by turning Freedoom's MAP01 lines into exits, finishes it, then plays the video back and measures it.

### The opening and the close (added after Lesson 70)

A replay is a short list of scenes (`Scene`, in `replay.ts`): the title picture, the game, the results if it finished the level, then the project's name and address. The game stands still until the title has melted away.

Each scene melts into the next, as the original's screens do. The game's own `Wipe` can't draw these melts, because it works on 320 by 200 pixels in the WAD's 256 colours, and the title picture has more of both. So how the strips fall is now a class of its own, `Melt`, and `melt.ts` uses it to move strips of full-size, full-colour pictures. `credits.ts` draws the last screen.

![The title picture melting away to show the game](img/68-video-melt.png)

![The last screen: MCP-Doom, and the address of its repo](img/68-video-credits.png)

## Gotchas & vanilla quirks

- **It can't be hurried.** The recorder films in real time, so a three-minute attempt takes three minutes.
- **A hidden tab gets no frames.** Left alone, the film would show a still while the music played on. So the film, the sound and the game all wait until you're back, and the gap isn't in the video.
- **The first frame is the thumbnail.** The first version opened on whatever was on screen before the replay. Now the replay's first picture is drawn before the camera starts.
- **Film a picture once.** The screen may refresh 60 times a second, but the game only makes 35 pictures. We film when a tic has run.
- **A browser may never answer.** Safari, asked to start a sound long after the last click, says neither yes nor no, and a recorder whose sound never started never finishes. Waiting for either left the page stuck. So the sound is started at a click and kept ready for the replay (`ReadySound`), and every such wait has a time limit (`within.ts`).
- **Drawing can happen later than you ask.** Safari copies one canvas to another some time after `drawImage` returns. At first both sides of a melt went through the same small canvas, so in Safari both came out as the old picture and nothing seemed to change. Chrome was fine. Now each side has its own.
- **A page may not make a sound until you've used it.** If you haven't clicked anything since the page loaded, the end screen asks you to press a button first.
- **Finish the film before switching off the sound.** The recorder needs both streams until it stops.
- **Videos were big, and bigger was no sharper.** We first filmed at 1600×1200 and 5 megabits a second: 32 MB a minute in Chrome, and 63 in Safari, which takes nearly twice what it's asked to. The game only has 320×200 pixels to show, so at 960×720 the same bits go much further. Now it's 1.5 megabits: about 13 MB a minute in Chrome and 22 in Safari, and hard to tell apart.
- **WebM files from a recorder often don't say how long they are.** Some players then can't skip around in them. An MP4 is better, so it's asked for first.
- **Tried in Chrome and Safari.** Firefox hasn't been tested.
- **A video shows the WAD's artwork.** Freedoom's licence lets you share it. A commercial WAD's may not.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `VideoRecorder` | none. `-timedemo` (`G_TimeDemo`, g_game.c) is the nearest: replaying a demo for its own sake, as fast as it will go |
| The 5 by 6 pixels | VGA mode 13h on a 4:3 monitor |
| `ReplaySound#tick` | `S_UpdateSounds` (s_sound.c), called from `D_DoomLoop` |

## Try it

```bash
npx playwright test video
```

![The end-of-level screen, with a video ready to download](img/68-end-of-level.png)

Or, with your agent connected, open http://localhost:1993. You don't have to wait for it to finish a level: under **Replays**, choose any attempt and press **Watch**. Keep the tab in view until the end, then press **Download the video**.

## Quiz (optional)

1. The game can replay five minutes of play in about a second. Why does the video of it take five minutes?
   <details><summary>Answer</summary>The browser's recorder films a live stream, and stamps each frame with the time it arrived. Play faster and you'd get a sped-up film. The sound, too, only comes out of WebAudio at normal speed.</details>
2. Why draw the video at 960×720, when the game only makes 320×200 pixels?
   <details><summary>Answer</summary>The original's pixels were a fifth taller than wide, and a video's are square, so the picture has to be stretched to 4:3. Three by 3.6 does that. And video compression blurs fine detail, so thin letters one pixel wide would suffer.</details>
3. What would the film look like if you switched tabs half way, and we did nothing about it?
   <details><summary>Answer</summary>The browser stops giving a hidden tab frames, so the game stands still. The recorder and the audio clock don't stop. You'd get a frozen picture, with music, for as long as you were away.</details>
4. The sounds go into a mix before they reach the speakers. Why not have the recorder listen to the speakers?
   <details><summary>Answer</summary>A page can't: that would let it record anything your computer plays. WebAudio gives a page a stream of its own sound only, and one mix with two outputs makes sure both hear the same.</details>

## Further reading

- MDN: *MediaRecorder*, *HTMLCanvasElement: captureStream()* and *MediaStreamAudioDestinationNode*.
- MDN: *Autoplay guide for media and Web Audio APIs*.
- Doom Wiki: *Aspect ratio*.
- `docs/mcp-requirements.md`: D3 and D4.
