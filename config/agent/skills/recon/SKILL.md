---
name: recon
description: Use to find defects nobody has filed, through a read-only pass over the project's surfaces, logs, contracts, and static analysis. Produces findings, never fixes. Use when asked to sweep, audit, recon, or check what is broken.
metadata:
  version: "1.0"
  tags: "discovery audit defects findings read-only"
---

# Recon

Recon finds work. It does not do work. Never edit source during a recon pass.

## One mode per run

Pick one mode at random, or the one the user names. Random coverage is the point: it reaches paths nobody remembers to check. Read the project's `AGENTS.md` for its surfaces, its log source, and its interfaces.

### 1. Surfaces

Open a screen, route, command, or endpoint from the project's set. Assert it returns real content rather than the loading, empty, or error state. Capture the output as evidence.

### 2. Logs

Mine the project's own output for the error signatures it already emits: failed requests, dropped payloads, retries, warnings, stack traces.

### 3. Contracts

Call the project's own interfaces with real inputs and compare the response shape against stored fixtures. Flag new error codes, a 200 with empty content, missing fields, and pagination changes. This is where most real bugs appear.

### 4. Static

Run the project's dead-code, lint, and dependency checks. Inventory the TODOs. Check code against the docs, where a name or a label has drifted.

## Dedupe

Before filing, build a key from the surface, the assertion, and the normalised error signature. Check the existing findings file and the source TODOs for the same key. Never file the same key twice.

## Bias to inaction

Promote a finding only when you are confident it is a real defect. When unsure, file it as `new` and leave it. Do not guess, and do not inflate severity.

## Output

Append to the project's findings file, `.omo/findings/queue.md` by default, creating the folder and the file if they are missing. Write evidence under `.omo/evidence/<topic>/`. Never fix, never commit.

Each entry:

```md
### F-001 · <mode> · <status>
- key: <surface> + <assertion> + <normalised error>
- found: DD MMM YYYY, by observer
- evidence: .omo/evidence/<topic>/<file>
- expected: <what should happen>
- actual: <what happened>
- severity: low | medium | high
- next: <empty, or the id it duplicates, or why it was rejected>
```

Statuses: `new`, `promoted`, `duplicate`, `rejected`, `fixed`. The finder writes only `new`.
