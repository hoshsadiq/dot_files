---
name: diagnose
description: Use when a known symptom needs checking before anyone acts on it — a pasted error, a stack trace, a failing check, a reported bug. Answers whether the symptom is still live and what already fixed it, without changing anything. Read-only. Hands off to /change when the symptom is live and a fix is wanted; a broad sweep is /recon instead.
metadata:
  version: "1.0"
  tags: "diagnosis incident read-only history symptom"
---

# Diagnose

Answer one question: is this symptom still live? Produce an answer, never a fix.

## Steps

1. **Pin the symptom.** Reduce the paste to a signature: the error text or status code, the resource, route or command, and the environment. State the signature in one line before searching, so the answer is checked against something fixed rather than a paraphrase.
2. **Find the code path.** Locate where the signature is produced: the message, the status code, the symbol. Record `file:line`.
3. **Look for a fix in history.** `git log -S"<signature>"`, `git log --oneline -- <path>`, merged pull requests. Read the commit or PR that touched the path and decide whether it addresses this signature, not a neighbouring one.
4. **Check where the fix sits.** A fix on the default branch does not help a branch that predates it, and a fix on a branch does not help the default branch. Use `git merge-base --is-ancestor <fix> HEAD`, or check whether the revision in question is behind.
5. **Answer with one of three words** — live, fixed, unresolvable:
   - fixed: name the commit or PR and the revision that carries it.
   - live: say what would change it, and since when it has been that way.
   - unresolvable: say exactly what evidence is missing. Do not guess towards a verdict.
6. **Hand off, do not fix.** If the symptom is live and a change is wanted, state the `/change` task in outcome terms ("make <symptom> stop happening"), then stop. The operator decides; do not begin editing.

## Rules

- Read-only. No worktree, no spawn, no edits, no commit.
- Cite the revision you checked. "Fixed on main" with no revision is not an answer.
- A reproduction is evidence of a live symptom. A failure to reproduce is not evidence of a fix.
- A symptom that was already fixed is a complete answer. Do not invent follow-on work to justify the pass.
- One symptom per pass. A sweep for defects nobody has filed is `/recon`.
