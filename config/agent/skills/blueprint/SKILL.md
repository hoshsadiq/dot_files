---
name: blueprint
description: Use when writing or changing code, to follow the project's documented structure and keep a change inside its ticket. Use when adding a feature, extending a flow, refactoring, or deciding where a piece of logic belongs.
metadata:
  version: "1.0"
  tags: "architecture structure boundaries scope refactoring"
---

# Blueprint

Follow the shape the project already has. Read its `AGENTS.md` first and match the layout, layering, and naming it documents.

## Rules

- Put new logic where its kind already lives. A layer does not reach past its neighbours to do another layer's job.
- One place owns each mechanism, the "how". Callers own the "why" and the "when". If two flows repeat the same operational block, pull it into one shared place and call it from both.
- Match the surrounding code: naming, error handling, async style, formatting. Do not introduce a second convention beside the first.
- Prefer a few lines over a new dependency.
- Delete dead code instead of commenting it out. Keep a commented seam only when a plan calls for it, and mark it with the plan path.

## When fixing a bug

Change only what the bug needs. Do not refactor around the fix. If the surrounding code should change, note it as a follow-up instead of doing it in the same change.

## Check

Use the project's build and lint commands from its `AGENTS.md`. Do not report a change as compiling on the strength of an editor or language server alone, since those can be wrong outside a real build.
