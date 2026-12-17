---
name: explain
description: Deep-dive explanation of a game-engine concept, file, or symbol in the MCP-Doom project (e.g. BSP, visplanes, fixed point, FixedMul, src/core/render/walls.ts), with web-dev analogies, a worked example, and mapping to the original 1993 engine. Use when the user asks how or why something in the engine works.
argument-hint: "<concept | file path | symbol>"
---

# /explain: deep-dive on a concept or code

Target: `$ARGUMENTS`. This is **read-only**: don't modify files.

## 1. Locate

- **File path or symbol**: read it (grep for the symbol if needed), plus the lesson notes in `docs/lessons/` where it was introduced.
- **Concept** (e.g. "visplanes", "BAM", "pegging"): find where it's implemented, if it is yet, and which lesson covers it in `docs/CURRICULUM.md`.
- If the concept belongs to a **future** lesson, say so. Give a conceptual preview without implementation detail and note which lesson builds it. Don't write code for it.

## 2. Explain (match depth to the question; usually 300–700 words)

Use these sections, skipping any that don't apply:

1. **One-line answer**: what it is, in one sentence.
2. **The problem it solves**: including the 1993 constraint (no FPU, slow memory, 320×200).
3. **How it works**: step by step, with a **Mermaid diagram** (the user's preference): a flowchart for data flow or a tree (BSP splits), a sequence diagram for call order, a state diagram for state machines. Use ASCII only where Mermaid can't express it (byte layouts, pixel grids, clip ranges along the screen columns, blockmap cells). If the lesson notes have a screenshot of it (`docs/lessons/img/`), point to it.
4. **Worked example**: concrete numbers traced through the code. For example: `FixedMul(0x18000, 0x20000)` → 1.5 × 2 = 3.0 → `0x30000`, shown step by step through our implementation.
5. **In our code**: `file:line` references and the key lines, quoted.
6. **In the original**: function and file names (e.g. `R_RenderSegLoop` in r_segs.c), noting any deliberate differences.
7. **Web-dev analogy**: only if it really helps, with a note on where the analogy breaks down.
8. **Gotchas**: common bugs and vanilla quirks related to it.

End with: "Want to go deeper on any part, or see it in the debugger/browser?" Suggest a specific way to observe it (a test to run, a debug view, a `wad-info` command).
