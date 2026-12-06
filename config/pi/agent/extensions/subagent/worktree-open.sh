#!/usr/bin/env bash
# pi-subagents worktreeSetupHook: give every managed child worktree a herdr
# workspace, so parallel writers are visible in the sidebar and grouped under
# their repo (which also fires worktree.opened for the review/setup plugins).
#
# Inside herdr only. Outside it this is a no-op. Never fails a run: a missing
# herdr, a refused checkout or a bad payload still exits 0 with `{}`.
#
# stdin  (pi-subagents): { repoRoot, worktreePath, agentCwd, branch, index, runId, baseCommit }
# stdout:                {}
set -uo pipefail

payload="$(cat 2>/dev/null || true)"
printf '{}\n'

[ -n "${HERDR_ENV:-}" ] || exit 0
command -v herdr >/dev/null 2>&1 || exit 0
command -v jq >/dev/null 2>&1 || exit 0

worktree_path="$(printf '%s' "$payload" | jq -r '.worktreePath // empty' 2>/dev/null)"
repo_root="$(printf '%s' "$payload" | jq -r '.repoRoot // empty' 2>/dev/null)"
branch="$(printf '%s' "$payload" | jq -r '.branch // empty' 2>/dev/null)"
[ -n "$worktree_path" ] || exit 0
[ -n "$repo_root" ] || repo_root="$(dirname "$worktree_path")"

args=(worktree open --cwd "$repo_root" --path "$worktree_path" --no-focus --trust-repository)
[ -n "$branch" ] && args+=(--label "$branch")

herdr "${args[@]}" >/dev/null 2>&1 || true
exit 0
