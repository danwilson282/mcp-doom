# WAD files

Put WAD files here. Everything in this folder except this README is gitignored. **Never commit game data.**

## Reference data: Freedoom

Tests, screenshots and lesson examples use **Freedoom**, a free (BSD-licensed) set of WADs compatible with the classic engine:

1. Download the latest release from https://freedoom.github.io/download.html
2. Copy these files here:

| File | Used for |
|---|---|
| `freedoom2.wad` | **Primary reference.** `MAPxx` naming. Most real-WAD tests and Playwright baselines use this |
| `freedoom1.wad` | Episodic `ExMy` naming. Tests for episode/map naming and level flow |

## Your own WADs

Any other IWAD or PWAD you own can go here too and be loaded in the browser shell or by `npm run wad-info`. Tests never depend on them.

## How tests use this folder

- Unit tests mostly use **synthetic WADs** built in memory (`test/helpers/wadBuilder.ts`), so they don't need anything here.
- Tests that need real data use `describeIfWad('freedoom2.wad', ...)`. They **skip with a message** if the file is missing.
- The Vite dev server serves this folder at `/wads/` (set up in Lesson 00).
