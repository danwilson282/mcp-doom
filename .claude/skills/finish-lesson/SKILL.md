---
name: finish-lesson
description: Complete the in-progress MCP-Doom lesson - run all checks, verify the lesson's Done-when criteria, update docs/PROGRESS.md, commit, and merge the lesson branch (PR via gh if a remote exists, otherwise a local no-ff merge).
disable-model-invocation: true
---

# /finish-lesson: verify, record, merge

## 1. Identify the lesson

- Run `git branch --show-current`. It must match `lesson/NN-slug`, and PROGRESS must show lesson NN as `in-progress`. If either doesn't match, stop and explain.
- Read the lesson's CURRICULUM entry (the **Done when** criteria) and PROGRESS (has the quiz been taken?).

## 2. Verify

1. Run `npm run check` (typecheck + Jest + Playwright). For Lesson 00 and earlier, run whatever scripts exist. Report a compact pass/fail summary. **If anything fails, stop.** Show the failure output and offer to fix it; don't merge red.
2. Check each **Done when** criterion and report it as ✅/❌ with evidence (test name, command output, or a "verify in browser: …" instruction for visual criteria; ask the user to confirm those).
3. **Observable outcome:** confirm it was demonstrated (command output shown, or the user confirmed the browser view). If the lesson draws something, check its screenshots exist in `docs/lessons/img/NN-*.png`, are embedded in the notes and are up to date (re-run the Playwright spec if unsure).
4. Confirm `docs/lessons/NN-slug.md` exists and has all sections (observable outcome, key concepts, Mermaid diagrams, plan, what we built, quiz…), and that no `TODO` placeholders remain (`grep -n TODO docs/lessons/NN-*.md`).
5. **Conventions:** every new source file has a colocated `*.test.ts` (type-only and barrel `index.ts` files excepted), and the lesson's diff introduces no `any`. Check with `git diff main...HEAD -- '*.ts' | grep -nE '^\+.*(:\s*any\b|\bas any\b|<any>|any\[\]|@ts-ignore)'`; fix any hits before merging.
6. Every lesson ends with a quiz. If the quiz column is empty, ask: "Take the quiz now (`/quiz`)? Or finish without it and take it later with `/quiz NN`?" Record a skip in PROGRESS **Notes**.
7. Run `git status` and make sure nothing in `wads/` (other than README.md) is staged or tracked.

## 3. Record

Update `docs/PROGRESS.md`:
- Set the lesson row to `done`, with today's date in **Completed**.
- Set **Current lesson** to the next `todo` lesson and **Status** to `not started`.
- If the curriculum changed during this lesson (splits or reorders), make sure the table matches CURRICULUM and add a line under **Notes**.

If this lesson established or changed commands, conventions or architecture (especially Lesson 00), update **CLAUDE.md** to match reality: the commands list and any "established in Lesson 00" placeholders.

Commit: `lesson NN: complete`.

## 4. Merge

Check for a remote with `git remote -v`.

- **Remote exists:** `git push -u origin lesson/NN-slug`, then `gh pr create --base main --title "Lesson NN: <Title>" --body <summary>`. The body covers the goal, the observable outcome (embed a screenshot if there is one), what was built, the Done-when checklist, the quiz score and a link to the notes file, and ends with the PR attribution line from the system reminder (if any). Give the user the PR URL. Ask before merging it (`gh pr merge --merge`).
- **No remote:** show `git log --oneline main..HEAD` and ask for confirmation. Then `git switch main && git merge --no-ff lesson/NN-slug -m "Merge lesson NN: <Title>"`. Keep the lesson branch (it's a bookmark into the course history) unless the user asks to delete it.

## 5. Close

One short paragraph: what they can do now that they couldn't before. Then a one-line teaser for the next lesson and the suggestion `/lesson`.
