---
name: verify
description: Use before claiming that any change works, and whenever evidence is needed for a fix or a feature. Produces build, test, run and measurement evidence, records a before and after state, and stops when something cannot be proven. Applies to every change, not only UI ones.
metadata:
  version: "1.0"
  tags: "evidence testing proof before-after refusal verification"
---

# Verify

No claim without evidence. "It should work" is not evidence. If you cannot prove it, say so and stop.

## Find the project's commands

Read the project's `AGENTS.md` for the build, test, lint, and run commands, then use them. If a command is missing, ask instead of guessing.

## The evidence ladder

Start at the top and stop at the first rung that actually proves the change.

1. **Build.** The project's build command exits 0. This is the source of truth for compile validity, not an editor or language server.
2. **Tests.** Run the test suite and report the pass count. Add a test when the change has a testable seam and none covers it.
3. **Run.** Exercise the real thing: a running app, a CLI invocation, an HTTP call, a rendered view. Capture the output.
4. **Measured numbers.** For anything without a visible surface, measure it. Timings, counts, sizes, and results before and after.

## Before and after

Record the failing state first, then the fixed state. Save both under a local evidence folder, per the project's `AGENTS.md` or `.omo/evidence/<topic>/`, with a one-line note of the command that produced each file. The pull request links to them.

## Refusal path

If a change cannot be proven, stop and state exactly what is missing and why. Do not guess, and do not report unverified work as done. When the acceptance criteria are impossible as written, say so and stay blocked. Bias to inaction: treat anything you are unsure about as unproven, not as finished.
