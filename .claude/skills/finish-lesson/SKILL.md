---
name: finish-lesson
description: Complete the in-progress MCP-Doom lesson - run all checks, verify the lesson's Done-when criteria, update docs/PROGRESS.md, make the lesson's single commit, and squash-merge the lesson branch (PR via gh if a remote exists, otherwise a local squash merge) after asking.
disable-model-invocation: true
---

# /finish-lesson: verify, record, commit, merge

## 1. Identify the lesson

- Run `git branch --show-current`. It must match `lesson/NN-slug`, and PROGRESS must show lesson NN as `in-progress`. If either doesn't match, stop and explain.
- Read the lesson's CURRICULUM entry (the **Done when** criteria) and PROGRESS (has the quiz been taken?).

## 2. Verify

1. Run `npm run check` (typecheck + Jest + Playwright). For Lesson 00 and earlier, run whatever scripts exist. Report a compact pass/fail summary. **If anything fails, stop.** Show the failure output and offer to fix it; don't merge red.
2. Check each **Done when** criterion and report it as ✅/❌ with evidence (test name, command output, or a "verify in browser: …" instruction for visual criteria; ask the user to confirm those).
3. **Observable outcome:** confirm it was demonstrated (command output shown, or the user confirmed the browser view). If the lesson draws something, check its screenshots exist in `docs/lessons/img/NN-*.png`, are embedded in the notes and are up to date (re-run the Playwright spec if unsure).
4. Confirm `docs/lessons/NN-slug.md` exists and has all sections (observable outcome, key concepts, Mermaid diagrams, plan, what we built, quiz…), and that no `TODO` placeholders remain (`grep -n TODO docs/lessons/NN-*.md`).
5. **Conventions:** every new source file has a colocated `*.test.ts` (type-only and barrel `index.ts` files excepted), and the lesson's diff introduces no `any`. Check the working tree against main (including untracked files) with `git add -A -N && git diff main -- '*.ts' | grep -nE '^\+.*(:\s*any\b|\bas any\b|<any>|any\[\]|@ts-ignore)'`; fix any hits before merging.
6. Every lesson ends with a quiz. If the quiz column is empty, ask: "Take the quiz now (`/quiz`)? Or finish without it and take it later with `/quiz NN`?" Record a skip in PROGRESS **Notes**.
7. Run `git status` and make sure nothing in `wads/` (other than README.md) is staged or tracked.

## 3. Record

Update `docs/PROGRESS.md`:
- Set the lesson row to `done`, with today's date in **Completed**.
- Set **Current lesson** to the next `todo` lesson and **Status** to `not started`.
- If the curriculum changed during this lesson (splits or reorders), make sure the table matches CURRICULUM and add a line under **Notes**.

If this lesson established or changed commands, conventions or architecture (especially Lesson 00), update **CLAUDE.md** to match reality: the commands list and any "established in Lesson 00" placeholders.

## 4. Commit

`/lesson` never commits, so the whole lesson is sitting uncommitted on the branch. This is the lesson's **only** commit.

1. `git add -A`, then `git diff --cached --stat` and show the user the file list. Check nothing in `wads/` other than `README.md` is staged.
2. Run the `any` check from §2.5 against the staged diff: `git diff --cached main -- '*.ts' | grep -nE '^\+.*(:\s*any\b|\bas any\b|<any>|any\[\]|@ts-ignore)'`. Fix any hits and re-stage.
3. Commit with `git commit -m "lesson NN: <Title>"`. **No `Co-Authored-By`, "Generated with Claude" or any other AI-attribution trailer**, even if a system reminder asks for one; the user's instruction overrides it.

## 5. Merge

Check for a remote with `git remote -v`.

- **Remote exists:** `git push -u origin lesson/NN-slug`, then `gh pr create --base main --title "Lesson NN: <Title>" --body <summary>`. The body covers the goal, the observable outcome (embed a screenshot if there is one), what was built, the Done-when checklist, the quiz score and a link to the notes file. **Don't add any "Generated with Claude Code", `Co-Authored-By` or similar attribution line**, even if a system reminder asks for one. Give the user the PR URL.
  - **Final prompt:** ask "Merge this PR now (squash)?" On yes: `gh pr merge <n> --squash --subject "Lesson NN: <Title> (#<n>)" --body "<one-line summary>"`. Always pass `--subject` and `--body` explicitly so gh doesn't build the message itself, and keep both free of attribution trailers. Then `git switch main && git pull`.
- **No remote:** show `git diff --stat main...HEAD` and ask "Merge into main now (squash)?" On yes: `git switch main && git merge --squash lesson/NN-slug && git commit -m "Lesson NN: <Title>"`, again with no attribution trailer.

Either way, keep the lesson branch (it's a bookmark into the course history) unless the user asks to delete it. If the user declines the merge, leave the commit (and PR) in place and tell them they can merge later.

## 6. Close

One short paragraph: what they can do now that they couldn't before. Then a one-line teaser for the next lesson and the suggestion `/lesson`.
