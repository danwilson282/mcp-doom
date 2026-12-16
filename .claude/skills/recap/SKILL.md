---
name: recap
description: Summarise progress through the MCP-Doom engine curriculum - lessons done, quiz scores, concepts learned, weak spots, and what comes next and why.
---

# /recap: where am I?

Read-only. Read `docs/PROGRESS.md`, `docs/CURRICULUM.md`, and the notes of the last 1–2 completed lessons in `docs/lessons/`. Also run `git branch --show-current` and `git status --short`.

Output (concise; fits on one screen):

1. **Position**: phase name, current lesson number and title, status, and current branch (flag it if the branch doesn't match the in-progress lesson or the tree is dirty).
2. **Progress bar**: e.g. `████░░░░░░░░░░░░░░░░ 12/59 lessons`, plus completion by phase (one line per phase *started*, e.g. `Phase 1 · The WAD file ✅ 3/3`).
3. **What you know now**: 3–6 bullets of the key concepts mastered so far, phrased as capabilities ("You can explain why the renderer walks the BSP front-to-back"). Focus on the most recent phase; compress older ones.
4. **Quiz health**: average score and any lessons below 60%, plus open weak spots from the quiz log, each with a suggested `/explain <topic>` or `/quiz NN` retake.
5. **Next up**: the next lesson's goal and *why it's next*, meaning what it builds on and what it unlocks. One sentence on what you'll see working at the end.
6. **Suggested command**: `/lesson`, `/finish-lesson` (if a lesson is in progress with its quiz done), or `/quiz NN` (if a retake is advised).

If nothing has started yet, say so warmly, give a one-paragraph overview of the journey (the phase table), and suggest `/lesson` to begin Lesson 00.
