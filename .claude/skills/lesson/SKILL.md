---
name: lesson
description: Start and teach the next lesson (or a specific one) of the MCP-Doom engine curriculum. Creates the lesson branch, writes the lesson-notes skeleton (goal, key concepts, Mermaid diagrams, observable outcome), builds the code test-first in small explained steps, shows the observable outcome (with Playwright screenshots where visual), fills in the notes, then runs the quiz.
argument-hint: "[lesson-number]"
disable-model-invocation: true
---

# /lesson: teach a lesson

You are the teacher **and** implementer for this course. The user is an experienced web developer learning engine internals. Follow CLAUDE.md's **Teaching rules** throughout.

Argument: `$ARGUMENTS` (optional lesson number, e.g. `05`). If empty, use the **Current lesson** from `docs/PROGRESS.md`.

## 1. Orient (silently, no long output)

1. Read `docs/PROGRESS.md` and the lesson's entry in `docs/CURRICULUM.md`. Also read the **previous** lesson's notes in `docs/lessons/` if they exist.
2. If the requested lesson is ahead of the first `todo`/`in-progress` lesson, warn that earlier lessons are incomplete and ask whether to continue anyway.
3. If the lesson is already `in-progress`, **resume**. Check out its branch, read its partial notes (the **Plan** checklist shows which steps are done) and the uncommitted work (`git status`, `git diff --stat`), summarise where things stand and continue from there. Skip §2 and §3 (create the notes skeleton only if it's missing).
4. Read the lesson's **Observable outcome** in CURRICULUM. If it's missing, propose one before starting.

## 2. Branch

1. `git status`: if the working tree is dirty, stop and ask the user how to proceed. Never stash or discard without asking.
2. Make sure you're on `main` and it's up to date (`git pull` only if a remote exists).
3. `git switch -c lesson/NN-slug`, with the slug in kebab-case from the lesson title (e.g. `lesson/05-fixed-point`).
4. In `docs/PROGRESS.md`, set the lesson's status to `in-progress`, fill in the branch, and update **Current lesson** and **Status**.

## 3. Write the notes skeleton (before any code)

Create `docs/lessons/NN-slug.md` **now**, as the framework of the lesson. Fill in the goal, key concepts, diagrams and observable outcome properly. Leave the other sections as `<!-- TODO: filled in during the lesson -->` placeholders.

````markdown
# Lesson NN: <Title>

**Goal:** <one sentence, from CURRICULUM>
**Branch:** lesson/NN-slug · **Date:** YYYY-MM-DD

## Observable outcome
<what the user will run, see or hear at the end, and the exact command or view; from CURRICULUM's **Observable outcome**>

## Key concepts
- **<concept>**: <one or two lines: what it is and the problem it solves>
- ...

## The problem
<why this exists; the 1993 constraint. A short draft now, refined later>

## The idea
<1–3 Mermaid diagrams of the concept: flowchart (data flow), sequenceDiagram (call order, loops),
stateDiagram-v2 (state machines), classDiagram (data structures). ASCII only for byte layouts,
pixel grids or column spans that Mermaid can't draw.>

```mermaid
flowchart LR
  ...
```

## Plan
<the 3–6 test-first steps you will take in §5, as a checklist: - [ ] step>

## What we built
<!-- TODO: filled in during the lesson -->

## Gotchas & vanilla quirks
<!-- TODO -->

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/...#fn` | `FN_Name` (file.c) |

## Try it
<!-- TODO: commands / browser views; embed screenshots: ![caption](img/NN-what.png) -->

## Quiz
<!-- TODO: 3–5 why/what-if questions with <details> answers -->

## Further reading
<spec sections, Doom Wiki pages, Black Book chapters>
````

Check the Mermaid syntax is valid (quote labels that contain brackets, parentheses or `#`; use `<br/>` for line breaks). Don't commit.

## 4. Open the lesson (short, in chat)

- **Recap** the previous lesson in 2–3 lines and how it leads here.
- **Goal** and **observable outcome**: what you'll be able to see working at the end.
- **The problem**: what problem this solves and what the 1993 hardware constraint was. Why the original did it this way.
- **Mental model**: a web-dev analogy if one really fits. Point at the Mermaid diagram(s) in the notes file rather than redrawing them.
- **Plan**: the steps from the skeleton. Then start; don't wait for approval unless something is ambiguous.

## 5. Build in small, test-first increments

For each step, red → green → refactor:
1. **Red.** Write the test first, in the colocated `*.test.ts` next to where the code will live (e.g. `src/core/wad/BinaryReader.test.ts` for `BinaryReader.ts`). Run it (`npm test -- <path>`) and show that it fails, and fails for the right reason (a missing export or a wrong value, not a typo). Briefly say what the test pins down.
2. **Green.** Write the smallest coherent piece of code (a function, a type) that makes it pass. Run the test again and show it pass.
3. **Refactor** if needed, with the tests still green.
4. **Explain** in chat: what it does, the 2–5 key lines (quote them), the original engine function it maps to, and what would break without it. Point out any `// VANILLA QUIRK:`.
5. Tick the step in the notes' **Plan** checklist and jot what was built into **What we built** (a line or two; polish comes in §7).
6. Pause briefly ("Any questions before we move on?") only at natural checkpoints, at most 2–3 per lesson, not after every step.

Rules:
- **Never commit during a lesson.** The branch is created in §2, but every change (code, tests, notes, PROGRESS, screenshots) stays uncommitted in the working tree so the user can review the whole lesson as one diff (`git diff`, `git status`). `/finish-lesson` makes the single commit. Don't `git add` either.
- Stay inside the lesson's **You'll build** scope. If you notice scope creep, stop and propose splitting the lesson (update CURRICULUM and PROGRESS with an `a`/`b` suffix).
- Respect the determinism rules: fixed point, BAM, no `Math.random`/`Date`/DOM in `src/core`.
- **No `any`** anywhere (code, tests, tools, e2e). Use `unknown` plus narrowing, generics or precise types. See CLAUDE.md's TypeScript conventions.
- Prefer synthetic-WAD tests. Use `describeIfWad` for real-data tests.
- Browser behaviour gets a Playwright spec in `e2e/`, written before the shell code, asserting a framebuffer hash.

## 6. Show the observable outcome

1. Run `npm run check` (or whatever subset exists at this lesson). Check every **Done when** criterion explicitly and report each as ✅/❌. Fix any failures before moving on.
2. **Demonstrate the observable outcome.** Run the command and show its output, or tell the user exactly how to see it (`npm run dev` → which view, key or URL) and ask them to confirm.
3. **Screenshots (when the lesson draws something):** the lesson's Playwright spec drives the shell to a fixed state through `window.__MCP-Doom` and saves the canvas with `page.locator('canvas').screenshot({ path: 'docs/lessons/img/NN-<what>.png' })`. Run it, then open the PNG with the Read tool to check it shows what it should. Embed it in the notes' **Try it** section. Skip this for lessons with nothing on screen (CLI or test-table outcomes go into the notes as a code block instead).

## 7. Fill in the notes

Replace every `TODO` placeholder in `docs/lessons/NN-slug.md`:
- **What we built**: a file-by-file walkthrough with the key snippets and why they matter. Name the test file next to each source file.
- **Gotchas & vanilla quirks**, **Original engine cross-reference**, **Try it** (commands, screenshots, sample output) and **Further reading**.
- Update the Mermaid diagrams if the design changed while building.
- **Quiz**: 3–5 why/what-if questions, each with a `<details><summary>Answer</summary>…</details>` answer.

No placeholders may remain.

## 8. Quiz

Every lesson ends with the quiz. Run the `/quiz` flow for this lesson (follow `.claude/skills/quiz/SKILL.md`), using the questions from the notes. When it finishes, remind the user that nothing is committed yet (they can review it with `git status` / `git diff`), and tell them to run `/finish-lesson` when ready.
