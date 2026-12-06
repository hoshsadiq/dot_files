---
name: change
description: Use at the start of any task that changes behaviour — a feature, fix, refactor, or config change. Runs the full factory workflow end to end (scope check, worktree, blueprint, verify, ship) without waiting to be asked, and stops at the pull request without merging. Trigger for any request that edits, adds, or fixes behaviour; not for pure questions, reviews, or read-only investigation.
metadata:
  version: "1.0"
  tags: "workflow worktree blueprint verify ship factory pipeline change"
---

# Change

Run the full workflow end to end for one behaviour-changing task, unprompted. Do not wait to be asked, and do not narrate the steps before starting.

## Route

`/change` is the operator saying a behaviour change is wanted. That settles the route: never
reclassify it as a question, a review, or a diagnosis, and never swap the chain for a read-only
pass because the change looks like it already exists. If the task states no outcome — an error
pasted with no "make it stop happening" — ask one question naming the routes (`/change` to fix,
`/diagnose` to find out whether the symptom is still live, `/recon` for a sweep) and stop. Do not
choose for them.

## Before planning

Restate the ticket in your own words and check that restatement against the repo, the open PR list, and `AGENTS.md`. If that context resolves the read, proceed without asking. If one real fork survives, surface that one with the choice named, not a vague "does this look right?". Log `understood as: ...` before multi-file or irreversible work, so a reviewer can check the work matched the read. Never ask what the repo already answers.

## Steps

1. **Scope check.** `gh pr list`, then `gh pr diff <n> --name-only` for open PRs, and look for uncommitted work in shared checkouts. On overlap with your task, stop and ask.
2. **Worktree** (`/worktree`). First action of the chain: hand the task to a session that lives in the worktree, so the work happens there and not in the pane this was typed into.

   ```sh
   wt spawn <slug> "You are already in the worktree <repo>/.worktrees/<slug> on branch <slug>; do not create or adopt another one. Task: <task>. Run the change chain from blueprint onward. Ship's review means five launched reviewer lanes over the finished diff, per /review-work. A self-review, or any review run inline without launching reviewers, does not satisfy it. If subagent is not in your tool list, call subagents_enable({}) before concluding you cannot launch reviewers."
   ```

   The prompt must say the worktree already exists, or the new session creates another one and recurses. It must also carry the review contract above: without it, a session that cannot see `subagent` reaches for a self-review and reports it as passing. `wt spawn` appends this session's id, so name the workspace and pane it landed in and stop: this session is the launcher, not the worker, and it stays answerable. A question about scope or a trade-off arrives here, because that context lives here; answer it with `session_send_message`. If the worker reports it cannot run the review, run it here instead of accepting a substitute. The one exception is a session already inside the task's worktree (`git rev-parse --show-toplevel` appears in `wt list`) — then work in place from step 3.
3. **Blueprint** (`/blueprint`). Read the project's `AGENTS.md`, follow its layout and conventions, and keep the change inside its ticket. Change only what the task needs.
4. **Verify** (`/verify`). Record the failing before state, then the fixed after state, under `.omo/evidence/<topic>/`, each with the command that produced it. Use the project's own build, test and run commands.
5. **Ship** (`/ship`). Commit signed (`git commit -S`), rebase onto the latest default branch, rerun the checks, push, open the pull request with the linked before/after evidence, run the title and body through `deslop`, then run the `review-work` loop until clean. Present the URL and stop — never merge.

## Rules

- One worktree and one branch per task. Never build on the default branch.
- The session that runs `/change` launches the worktree session and stops; the work and its evidence happen in the worktree.
- The launcher stays answerable. A spawned session holds no lineage to this one, so decisions it cannot make alone come back here as messages; answer them there.
- Evidence before claims. If a change cannot be proven, stop and say so.
- A capability claim is not evidence. If a session says it cannot launch reviewers, check the tool list and `subagents_enable` before accepting it.
- The merge is the human's call.
