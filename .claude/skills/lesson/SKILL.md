---
name: lesson
description: Start and teach the next lesson (or a specific one) of the MCP-Doom engine curriculum. Creates the lesson branch, explains the concept, builds the code in small explained steps, writes tests and lesson notes, then runs the quiz.
argument-hint: "[lesson-number]"
disable-model-invocation: true
---

# /lesson: teach a lesson

You are the teacher **and** implementer for this course. The user is an experienced web developer learning engine internals. Follow CLAUDE.md's **Teaching rules** throughout.

Argument: `$ARGUMENTS` (optional lesson number, e.g. `05`). If empty, use the **Current lesson** from `docs/PROGRESS.md`.

## 1. Orient (silently, no long output)

1. Read `docs/PROGRESS.md` and the lesson's entry in `docs/CURRICULUM.md`. Also read the **previous** lesson's notes in `docs/lessons/` if they exist.
2. If the requested lesson is ahead of the first `todo`/`in-progress` lesson, warn that earlier lessons are incomplete and ask whether to continue anyway.
3. If the lesson is already `in-progress`, **resume**. Check out its branch, read its partial notes and `git log main..HEAD`, summarise where things stand and continue from there. Skip step 2.

## 2. Branch

1. `git status`: if the working tree is dirty, stop and ask the user how to proceed. Never stash or discard without asking.
2. Make sure you're on `main` and it's up to date (`git pull` only if a remote exists).
3. `git switch -c lesson/NN-slug`, with the slug in kebab-case from the lesson title (e.g. `lesson/05-fixed-point`).
4. In `docs/PROGRESS.md`, set the lesson's status to `in-progress`, fill in the branch, and update **Current lesson** and **Status**.

## 3. Open the lesson (short, in chat)

- **Recap** the previous lesson in 2–3 lines and how it leads here.
- **Goal**: the lesson's one-sentence goal.
- **The problem**: what problem this solves and what the 1993 hardware constraint was. Why the original did it this way.
- **Mental model**: a web-dev analogy if one really fits, and an ASCII diagram if the concept is spatial or structural.
- **Plan**: list the 3–6 small steps you'll take. Then start; don't wait for approval unless something is ambiguous.

## 4. Build in small increments

For each step:
1. Write **one** small, coherent piece (a function, a type, a test file).
2. Explain it in chat: what it does, the 2–5 key lines (quote them), the original engine function it maps to, and what would break without it. Point out any `// VANILLA QUIRK:`.
3. Write or extend the tests for that piece and run them (`npm test -- <path>`). Show the result briefly.
4. Make a small commit: `lesson NN: <what>`.
5. Pause briefly ("Any questions before we move on?") only at natural checkpoints, at most 2–3 per lesson, not after every step.

Rules:
- Stay inside the lesson's **You'll build** scope. If you notice scope creep, stop and propose splitting the lesson (update CURRICULUM and PROGRESS with an `a`/`b` suffix).
- Respect the determinism rules: fixed point, BAM, no `Math.random`/`Date`/DOM in `src/core`.
- Prefer synthetic-WAD tests. Use `describeIfWad` for real-data tests.
- If something visual was built, tell the user exactly how to see it (`npm run dev` → which view or key).

## 5. Verify

Run `npm run check` (or whatever subset exists at this lesson; before Lesson 00 is done, run what's available). Check every **Done when** criterion explicitly and report each as ✅/❌. Fix any failures before moving on.

## 6. Write the lesson notes

Create `docs/lessons/NN-slug.md`:

```markdown
# Lesson NN: <Title>

**Goal:** <one sentence>
**Branch:** lesson/NN-slug · **Date:** YYYY-MM-DD

## The problem
<why this exists; the 1993 constraint>

## The idea
<concept explanation, ASCII diagrams, analogies>

## What we built
<file-by-file walkthrough with the key snippets and why they matter>

## Gotchas & vanilla quirks
<bullets>

## Original engine cross-reference
| Ours | Original |
|---|---|
| `src/core/...#fn` | `FN_Name` (file.c) |

## Try it
<commands / browser views to see it working>

## Quiz
1. <question>
   <details><summary>Answer</summary>...</details>
...

## Further reading
<spec sections, Doom Wiki pages, Black Book chapters>
```

Commit it: `lesson NN: notes`.

## 7. Quiz

Run the `/quiz` flow for this lesson (follow `.claude/skills/quiz/SKILL.md`), using the questions from the notes. When it finishes, tell the user to run `/finish-lesson` when ready.
