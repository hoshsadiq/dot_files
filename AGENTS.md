# dot_files project rules

## Worktrees

Create and remove worktrees with `wt`, never `git worktree`. `wt` also closes the herdr workspace and keeps the session store in step, and raw `git worktree` leaves both behind. The sandbox refuses `git worktree add` and `git worktree remove` for that reason.

```
wt <branch> [--base <ref>]    create, print the path
wt spawn <branch> "<prompt>"  create, start an agent in it, send the prompt
wt rm <branch> --delete-branch
```

## Shell config

Never point `DOT_FILES` at a worktree to source its shell config: zim rebuilds its global `~/.config/zim/init.zsh` from that variable and freezes the worktree path into it, so every shell breaks once the worktree is gone. Test a shell change in a subshell with its own `ZIM_HOME`.
