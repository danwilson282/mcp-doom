# Lesson 00: Tooling & project skeleton

**Goal:** A strict TypeScript ESM project where `npm run check` runs a passing typecheck, Jest test and Playwright test.
**Branch:** lesson/00-tooling-project-skeleton · **Date:** 2026-12-16

## The problem

The 1993 engine shipped on DOS, but id developed it on NeXTSTEP and it was soon ported to Linux, and later to nearly everything. That worked because the source was split in two:

- **Portable game code**: `w_wad.c` (data), `r_*.c` (renderer), `p_*.c` (playsim), `g_game.c`, `m_*.c`. It knows nothing about the machine. The renderer writes palette indices into a plain byte buffer (`screens[0]`).
- **A thin "implementation" layer**: `i_video.c`, `i_sound.c`, `i_system.c`, `i_net.c`. It copies that buffer to VGA memory or an X11 window, reads the keyboard and plays sound.

Porting meant rewriting only the `i_` files. We want the same property for a different reason. The engine core must run **in the browser and headless in Node** (for the future MCP server), and it must be **deterministic**: the same WAD and inputs must produce the same frames, every time. Determinism dies quietly. One `Math.random()` or `Date.now()` in the sim and demo playback desyncs with no error.

So Lesson 00 isn't really about tooling. It builds the **guard rails** that keep `src/core` portable and deterministic for the next 58 lessons.

## The idea

```
   src/platform/browser  ──imports──▶  src/core     ✅  (i_video.c → r_main.c direction)
   src/core              ──imports──▶  src/platform ❌

   Two independent guards on src/core:

   1. tsc -p tsconfig.core.json      lib: ["ES2023"], types: []
        → `document`, `window`, `setTimeout`, `fs` types don't exist → compile error

   2. jest src/core/architecture.test.ts
        → scans import specifiers: no node:*, no ../platform, no npm packages
        → scans for globals that DO type-check but break determinism:
          Math.random, Date, performance, timers, process, globalThis
```

Web-dev analogy: `src/core` is a framework-agnostic domain package in a monorepo, like a pure reducer library. The browser shell is the React app that consumes it. Usually the "don't import the UI from the domain layer" rule is enforced by code review or an ESLint boundary plugin. Here it's enforced by the type checker and a test.

Why both guards? Each catches what the other misses:

| Leak | `tsconfig.core.json` | architecture test |
|---|---|---|
| `document.title` | ✅ no DOM lib | ✅ banned global |
| `import { readFileSync } from 'node:fs'` | ❌ (`@types/node` is installed for the app) | ✅ |
| `import '../platform/browser/main'` | ❌ (a valid relative import) | ✅ |
| `Math.random()`, `new Date()` | ❌ (part of ES2023) | ✅ |

## What we built

**`package.json`**: `"type": "module"` makes every `.ts`/`.js` file native ESM. `"license": "GPL-2.0-or-later"` is needed because later lessons port GPL data tables (`finesine`, `rndtable`, `mobjinfo`), and `LICENSE` holds the full text. Scripts:

```json
"dev": "vite",
"test": "node --experimental-vm-modules --no-warnings=ExperimentalWarning node_modules/jest/bin/jest.js",
"test:e2e": "playwright test",
"typecheck": "tsc -p tsconfig.json --noEmit && tsc -p tsconfig.core.json --noEmit",
"check": "npm run typecheck && npm test && npm run test:e2e"
```

Jest's native ESM support still needs Node's `--experimental-vm-modules` flag, so we call Jest's bin through `node` directly.

**`tsconfig.base.json` / `tsconfig.json` / `tsconfig.core.json`**: the shared strict settings (`strict`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `moduleResolution: "bundler"` so extensionless imports work in Vite, Jest and tsx). The app config adds `DOM` and `node` types. The core config narrows to:

```jsonc
"lib": ["ES2023"],
"types": []          // don't auto-load @types/node
"exclude": ["src/core/**/*.test.ts"]   // tests run in Node and may use fs
```

**`jest.config.ts`**: the `ts-jest/presets/default-esm` preset with `useESM: true`. Tests are colocated (`*.test.ts`) under `src`, `test` and `tools`.

**`test/helpers/describeIfWad.ts`**: `describeIfWad('freedoom2.wad', 'name', (wadPath) => …)`. If the WAD is missing, it registers a single skipped test named after the missing file, and **the callback is never called**. That matters because Jest still runs the body of a `describe.skip` to collect its tests, so a naive skip would still execute `readFileSync(missing)`.

**`src/core/architecture.test.ts`**: walks `src/core/**/*.ts` (skipping tests), strips comments, and checks import specifiers and banned globals. It also tests its own scanner against every import form (`from`, `export … from`, side-effect `import 'x'`, dynamic `import('x')`). A guard that silently matches nothing would be worse than no guard.

**`vite.config.ts`**: a `serveWads()` plugin, which is Connect middleware like Express's `app.use`. It streams `wads/<file>` at `/wads/<file>`. `basename()` blocks path traversal. WADs are kept out of `public/` so they never end up in a build.

**`index.html` + `src/platform/browser/main.ts`**: a blank black page that calls `engineBanner()` from core. This is the first platform → core call.

**`playwright.config.ts` + `e2e/shell.spec.ts`**: `webServer` starts Vite automatically. The tests check that the page loads with no JS errors, that core ran in the browser, that `/wads/README.md` is served, and that traversal is blocked.

**Folder skeleton**: `src/core/{wad,math,map,render,sim,game,audio,ui}`, `src/platform/browser`, `test/helpers`, `tools`, `e2e` (empty folders hold a `.gitkeep`).

## Gotchas & vanilla quirks

- **TypeScript 7 is the native (Go) compiler and has no JS API.** ts-jest needs that API (its peer range is `typescript <7`), so we pin TypeScript 6. Revisit when ts-jest supports TS 7.
- `Math.random` and `Date` are standard ECMAScript, so no tsconfig can ban them. Only the architecture test catches them.
- The banned-globals scan is a regex over comment-stripped source. A string literal such as `'Date'` would trip it. That's acceptable for now; we can switch to the TS AST if it ever bites.
- `master` was renamed to `main` locally. The GitHub remote still has `master` until it's pushed and the default branch is switched.
- No vanilla quirks yet. This lesson has no engine code.

## Original engine cross-reference

| Ours | Original |
|---|---|
| `src/core/**` (pure, portable) | `w_*.c`, `r_*.c`, `p_*.c`, `g_game.c`, `m_*.c` |
| `src/platform/browser/**` | `i_video.c`, `i_sound.c`, `i_system.c`, `i_main.c` |
| `src/platform/browser/main.ts` | `main()` in `i_main.c` → `D_DoomMain` (d_main.c) |
| architecture test | (a convention in the original, never enforced) |

## Try it

```bash
npm run check          # typecheck + jest + playwright
npm run dev            # open http://localhost:5173 → black page showing "MCP-Doom 0.0.0"
curl -I http://localhost:5173/wads/README.md   # the wads middleware
npm test -- --verbose  # see the describeIfWad skip message
```

Prove the guards: add `export const t = document.title;` to `src/core/leak.ts` and run `npm run typecheck`. Then replace it with `export const r = Math.random();` and run `npm test`. Delete the file afterwards.

## Quiz

1. Why does the engine core need two separate guards (the tsconfig *and* the architecture test)? Name a leak each one catches that the other misses.
   <details><summary>Answer</summary>The tsconfig removes DOM and Node *types*, so globals like `document` don't compile. But `Math.random`/`Date` are plain ES2023 and do compile, and a relative import of `../platform/...` or `node:fs` resolves fine because `@types/node` is installed for the app. The test catches those by scanning source text. Conversely, the tsconfig catches DOM globals reached in ways a regex might miss (e.g. a type like `HTMLCanvasElement` in a signature).</details>
2. Suppose someone adds `const seed = Date.now()` to the playsim and every test still passes. What breaks later, and why is it hard to notice?
   <details><summary>Answer</summary>Determinism. Demo playback (and an agent replaying a ticcmd sequence) relies on the same inputs producing the same state. A wall-clock value differs on every run, so demos desync silently: nothing throws, the replay just drifts. It's hard to notice because each individual run looks fine.</details>
3. What is the original engine's equivalent of our core/platform split, and what practical benefit did it give id Software in 1993–97?
   <details><summary>Answer</summary>The portable game code (`r_`, `p_`, `w_`, `g_` files) versus the system-specific `i_*.c` files. The renderer only wrote a byte buffer, and `I_FinishUpdate` put it on screen. Porting (DOS ↔ NeXTSTEP ↔ Linux and others) meant rewriting only the small `i_` layer.</details>
4. Why does `describeIfWad` register a skipped placeholder test instead of just calling `describe.skip(name, fn)`?
   <details><summary>Answer</summary>Jest still executes `describe.skip` bodies to collect tests, so `fn` would run with a path to a missing file and could throw while collecting (e.g. from a top-level `readFileSync`), failing the run. The placeholder also gives a visible message saying which WAD is missing.</details>
5. Why serve WADs through a custom middleware instead of putting them in Vite's `public/` folder?
   <details><summary>Answer</summary>Anything in `public/` is copied into the production build, which risks distributing game data. The middleware serves the gitignored `wads/` folder only in the dev server, and `basename()` stops path traversal out of it.</details>

## Further reading

- linuxdoom-1.10 source: compare the size of `i_video.c` with `r_*.c` to see how thin the platform layer is.
- Fabien Sanglard, *Game Engine Black Book: DOOM*, the chapter on the NeXTSTEP development setup and portability.
- TypeScript handbook: `lib` and `types` compiler options.
- Jest docs: "ECMAScript Modules". Playwright docs: "Web server".
