---
name: quiz
description: Interactive comprehension quiz on a MCP-Doom curriculum lesson. Asks 3-5 questions one at a time, grades each answer with an explanation, and records the score in docs/PROGRESS.md.
argument-hint: "[lesson-number]"
---

# /quiz: check understanding

Argument: `$ARGUMENTS` (optional lesson number). If empty, use the **Current lesson** in `docs/PROGRESS.md`. If that lesson has no notes yet, use the most recent lesson that does.

## 1. Prepare

- Read `docs/lessons/NN-*.md` (use its `## Quiz` section as the question bank) and the lesson's CURRICULUM entry. Skim the lesson's code if a question references it.
- Pick **3–5 questions**. If the quiz log in PROGRESS lists weak spots from earlier lessons that relate to this one, add one review question about them.
- Good questions test understanding, not memory of names. For example:
  - *Why*: "Why does `FixedMul` split the operands instead of multiplying directly?"
  - *What if*: "What would you see if `solidsegs` were never cleared between frames?"
  - *Predict*: "A seg spans 200° of view angle. What happens to it, and why?"
  - *Connect*: "How does the BSP's front-to-back order make the clip-range early-out possible?"
- Avoid trivia ("what's the lump size of SIDEDEFS?") unless the number itself carries meaning.

## 2. Ask, one question at a time

1. Ask **one** question in plain text and wait for the user's answer. Don't use multiple choice unless the user asks for it; free recall is the point.
2. Grade it: **✅ correct**, **🟡 partly** (say what's missing), or **❌ not quite**. Then give a short explanation that adds something: a link to the code (`file:line`), an analogy or a consequence.
3. If the user says "I don't know", that's fine. Give a hint first; if they still don't know, explain the answer and count it as ❌.
4. Move on to the next question.

## 3. Wrap up

- Score: `X / N` (🟡 counts as half).
- **Weak spots**: 1–2 concepts to revisit, with a pointer (notes section, `/explain <topic>`), or "none 🎉".
- Update `docs/PROGRESS.md`:
  - Set the lesson row's **Quiz** column to `X/N` (if retaken, keep the best score and note the retake).
  - Append to **Quiz log**: `- YYYY-MM-DD · Lesson NN · X/N · weak: <topics or none>`.
- Don't commit (`/finish-lesson` does that). If this lesson is already merged, say the PROGRESS change is uncommitted.
