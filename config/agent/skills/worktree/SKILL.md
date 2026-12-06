---
name: worktree
description: Use at the start of any task that changes behaviour, to run the work in an isolated Git worktree branched from the default branch, so parallel agents do not overwrite each other. Use when starting a feature, fix, or refactor, or when more than one task is in flight. Not needed for a lone comment, doc, or typo edit.
metadata:
  version: "1.0"
  tags: "git worktree isolation parallel agents branch"
---

# Worktree

Never build on the default branch. Give every behaviour-changing task its own worktree and branch, so parallel agents cannot overwrite each other.

## Steps

1. Check what already exists: `wt list`. Reuse a worktree that covers the task instead of creating a second one.
2. Fetch the base and find the default branch: `git fetch origin`, then `git symbolic-ref refs/remotes/origin/HEAD` (usually `main`).
3. Create the worktree from the remote default branch, not from a local one:

   ```sh
   wt <slug> --base origin/<default>
   ```

   `<slug>` is short kebab-case, taken from the task: `fix-queue-scroll`, `add-auth-cache`. The worktree lands at `<repo>/.worktrees/<slug>` on branch `<slug>`, and `wt` prints that path on stdout, so the whole step can be `cd "$(wt <slug> --base origin/<default>)"`.

   Inside herdr, `wt` creates the worktree through `herdr worktree create`, so it appears grouped under its repo in the sidebar and fires `worktree.created` for any review or setup plugin listening. Run anywhere else it falls back to `git worktree add` with the same layout.

   To put the agent in that worktree instead of working in this pane, use `wt spawn <slug> "<prompt>"`: it creates the worktree, starts a pi session in the worktree's own pane, and sends it the prompt. The prompt must say the worktree already exists, or the new session creates another one. `wt spawn` then appends a line carrying the launcher's own session id and the tool that reaches it, so the child can ask back instead of guessing. The child is a peer session, not a subagent: pi records no parent for it, so that line is the only link between the two. It is dropped when pi gave no session id.
4. Do all work inside `.worktrees/<slug>`, including builds and tests.
5. Stay on that branch. Do not commit to the default branch. Force-push only your own branch, and only with `--force-with-lease`.

## Project setup

Each worktree is a fresh checkout, so run the project's install or generate step inside it before building. Read the project's `AGENTS.md` for that command.

If `.worktrees/` is not already ignored, add it to `.gitignore` in the same change, or it will show up in every status.

## Finish

After the pull request is merged, remove the worktree and its branch:

```sh
wt rm <slug> --delete-branch
```

## Exceptions

A single edit that changes no behaviour, such as a comment, a typo, or docs, may stay on the default branch when no other task is running. Anything that changes behaviour gets a worktree, even when it is one line.
