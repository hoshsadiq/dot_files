# dot_files project rules

## Worktrees and shell config

Never point `DOT_FILES` at a worktree to source its shell config: zim rebuilds its global `~/.config/zim/init.zsh` from that variable and freezes the worktree path into it, so every shell breaks once the worktree is gone. Test a shell change in a subshell with its own `ZIM_HOME`.
