---
name: ship
description: Use when a change is built and proven, to commit it, push the branch and open the pull request with the before and after evidence, then run an independent review loop. Presents the URL and never merges.
metadata:
  version: "1.0"
  tags: "commit push pull-request review evidence handover"
---

# Ship

Only start when `verify` produced evidence. A change with no evidence is not ready to ship.

## Commit

- Sign every commit: `git commit -S`.
- Short imperative messages, matching the project's existing style, one logical change per commit.
- Rebase onto the latest default branch, then rerun the project's checks on the rebased branch.

## Push

- Push the branch, setting the upstream on the first push: `git push -u origin <branch>`.
- After rebasing an already-pushed branch, use `--force-with-lease`, on your own branch only.
- If the branch tracks a fetch-only remote, such as an `upstream` whose push URL is `no_push`, push to the writable remote explicitly instead.

## Pull request

- what changed and why
- the before and after evidence, linked
- how it was verified, with the exact commands
- any follow-up deliberately left out

Run the title and body through `deslop` before posting.

## Review loop

The reviewer must not be the author, and the session that wrote the diff must not review its own diff. Run the `review-work` skill, whose five lanes are launched as independent reviewer subagents over the finished diff. An inline pass, a self-review, or a lane the author ran itself does not count.

- If `subagent` is not in your tool list, call `subagents_enable({})` first. A fresh pi session registers `subagent` but leaves it inactive.
- If a lane is absent, unreachable, or replaced, the verdict is INCONCLUSIVE. Do not open the PR as clean and do not substitute a self-review — report the gap and stop.
- Fix the actionable findings, run `verify` again for the affected area, and re-run the full review after every fix commit that changes the diff. Repeat until clean.

For a messy diff, run `code-simplifier` before the review. If the review cannot reach a clean state after three rounds, stop and report what is blocking instead of continuing to edit.

## Present and stop

End by presenting the pull request URL. Do not merge, the merge is the human's call. Clean up the worktree after the merge lands, per the `worktree` skill.
