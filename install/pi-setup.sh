#!/bin/bash
set -euo pipefail

DOT_FILES="${DOT_FILES:-$HOME/dot_files}"
PI_CONFIG="$DOT_FILES/config/pi"
PI_DIR="$HOME/.pi"

mkdir -p "$PI_DIR/agent/extensions" "$PI_DIR/agent/agents"

# APPEND_SYSTEM.md adds tool guidance to pi's system prompt
ln -sfn "$PI_CONFIG/agent/APPEND_SYSTEM.md" "$PI_DIR/agent/APPEND_SYSTEM.md"

# settings.json lives in the repo and is symlinked in. pi writes through the
# symlink, so the repo file stays the source of truth; keep a copy here and the
# two drift apart within a day.
if [ -e "$PI_DIR/agent/settings.json" ] && [ ! -L "$PI_DIR/agent/settings.json" ]; then
  echo "warn: $PI_DIR/agent/settings.json is a real file, leaving it alone" >&2
else
  ln -sfn "$PI_CONFIG/agent/settings.json" "$PI_DIR/agent/settings.json"
fi

# mcp.json holds the server list, so it lives in the repo for the same reason.
# A real file from before the move is copied in once, so its servers survive.
if [ -e "$PI_DIR/agent/mcp.json" ] && [ ! -L "$PI_DIR/agent/mcp.json" ]; then
  if [ -e "$PI_CONFIG/agent/mcp.json" ]; then
    echo "warn: $PI_DIR/agent/mcp.json is a real file, leaving it alone" >&2
  else
    cp "$PI_DIR/agent/mcp.json" "$PI_CONFIG/agent/mcp.json"
  fi
fi
if [ ! -e "$PI_DIR/agent/mcp.json" ] || [ -L "$PI_DIR/agent/mcp.json" ]; then
  ln -sfn "$PI_CONFIG/agent/mcp.json" "$PI_DIR/agent/mcp.json"
fi

# pi-subagents role profiles: pi-specific frontmatter, so they live here rather
# than in the shared ~/.agents hub
for file in "$PI_CONFIG"/agent/agents/*.md; do
  ln -sfn "$file" "$PI_DIR/agent/agents/$(basename "$file")"
done

rm -f "$PI_DIR/agent/skills" # skills are read from ~/.agents/skills now

mise install "npm:@earendil-works/pi-coding-agent"

# pi's launcher shim execs a bare `node`, so a project node pin (e.g. goship's
# 24.21.0, ABI 137) changes the ABI pi runs on while its native extensions stay
# built for the global node (ABI 147). The shim prefers $basedir/node when it
# exists, so link the global node beside it and the project pin stops applying.
# Must run before the `pi install` lines below, so extension builds match the
# node pi will actually run on.
if PI_NODE_DIR="$(cd "$HOME" && mise where node)"; then
  PI_BIN_DIR="$(dirname "$(readlink -f "$(command -v pi)")")"
  ln -sfn "$PI_NODE_DIR/bin/node" "$PI_BIN_DIR/node"
else
  echo "warn: could not resolve the global node; pi will inherit the project's node" >&2
fi

pi install npm:pi-auto-router
pi install npm:pi-subagents
pi install npm:pi-web-access
pi install npm:pi-mcp-adapter
pi install npm:@juicesharp/rpiv-todo
pi install npm:@juicesharp/rpiv-ask-user-question
pi install npm:@cortexkit/pi-magic-context
pi install npm:pi-sessions
pi install npm:pi-undo-redo
pi install npm:@vanillagreen/pi-qol
pi install npm:@sting8k/pi-droid-styling
pi install npm:pi-vimotion

# The fleet inspector writes child transcripts without their reasoning and gives
# the transcript no keys of its own, so a lane reads as tool calls only. Patch it
# after every install: the package ships unminified src, and a version bump that
# moves these lines makes the patch fail loudly instead of half-applying.
if ! patch -p1 --forward --dry-run -s -d "$PI_DIR/agent/npm/node_modules/pi-subagents" \
     < "$DOT_FILES/install/patches/pi-subagents-transcript.patch" >/dev/null 2>&1; then
  echo "warn: pi-subagents transcript patch no longer applies; the fleet inspector will hide reasoning" >&2
else
  patch -p1 --forward -s -d "$PI_DIR/agent/npm/node_modules/pi-subagents" \
    < "$DOT_FILES/install/patches/pi-subagents-transcript.patch"
fi

ln -sfn "$PI_CONFIG/agent/extensions/provider-whitelist" "$PI_DIR/agent/extensions/provider-whitelist"
# Pins the bash tool to a container and gates the file tools by path.
ln -sfn "$PI_CONFIG/agent/extensions/sandbox" "$PI_DIR/agent/extensions/sandbox"
ln -sfn "$PI_CONFIG/agent/extensions/file-policy" "$PI_DIR/agent/extensions/file-policy"
# Lifts a subagent task that arrived nested in options or args to the top level.
ln -sfn "$PI_CONFIG/agent/extensions/subagent-task-alias" "$PI_DIR/agent/extensions/subagent-task-alias"
# Blocks the first edit to a file, or the first run of a command, that a skill
# claims via metadata.auto-load until that skill has been loaded.
ln -sfn "$PI_CONFIG/agent/extensions/skill-guard" "$PI_DIR/agent/extensions/skill-guard"
# Rejects subagent launches without a task and tells the model how to retry.
ln -sfn "$PI_CONFIG/agent/extensions/subagent-guard" "$PI_DIR/agent/extensions/subagent-guard"
# The prose lint CLI and the prose guard are one script: dot_files/bin/prose-lint.ts.
ln -sfn "$DOT_FILES/bin/prose-lint.ts" "$PI_DIR/agent/extensions/prose-guard.ts"
# Same again for complexity: the CLI, and the post-write warning, are one file.
ln -sfn "$DOT_FILES/bin/complexity-lint.ts" "$PI_DIR/agent/extensions/complexity-guard.ts"
ln -sfn "$PI_CONFIG/agent/extensions/mac-system-theme" "$PI_DIR/agent/extensions/mac-system-theme"
# pi-subagents reads its own config from this directory: the worktree setup hook
# that surfaces managed child worktrees as herdr workspaces lives there.
ln -sfn "$PI_CONFIG/agent/extensions/subagent" "$PI_DIR/agent/extensions/subagent"
ln -sfn "$DOT_FILES/config/pi/agent/openrouter-catalog.json" "$PI_DIR/agent/openrouter-catalog.json"
# Adds OpenRouter models pi's own catalog has not picked up yet. Refreshes in the
# background on session_start and never blocks startup.
ln -sfn "$PI_CONFIG/agent/extensions/openrouter-catalog" "$PI_DIR/agent/extensions/openrouter-catalog"

# Override built-in dark/light themes with Catppuccin so pi boots with correct
# colours (avoids flash of default theme before custom theme loads).
# These get overwritten on pi updates, so this runs on every setup.
PI_BUILTIN_THEMES="$(dirname "$(dirname "$(readlink -f "$(which pi)")")")/dist/modes/interactive/theme"
if [ -d "$PI_BUILTIN_THEMES" ]; then
  jq '.name = "dark"' "$PI_CONFIG/agent/themes/catppuccin-mocha.json" >"$PI_BUILTIN_THEMES/dark.json"
  jq '.name = "light"' "$PI_CONFIG/agent/themes/catppuccin-latte.json" >"$PI_BUILTIN_THEMES/light.json"
fi

# Symlink custom catppuccin themes for the auto format ("latte/mocha")
mkdir -p "$PI_DIR/agent/themes"
ln -sf "$PI_CONFIG/agent/themes/catppuccin-mocha.json" "$PI_DIR/agent/themes/catppuccin-mocha.json"
ln -sf "$PI_CONFIG/agent/themes/catppuccin-latte.json" "$PI_DIR/agent/themes/catppuccin-latte.json"
ln -sf "$PI_CONFIG/agent/extensions/auto-router.routes.json" "$PI_DIR/agent/extensions/auto-router.routes.json"
# Sidebar layout: the sidebar owns the status surface, so pi's footer is not drawn.
ln -sfn "$PI_CONFIG/agent/sidebar-tui.json" "$PI_DIR/agent/sidebar-tui.json"

# Shared assets (AGENTS.md, prompt templates, skills hub) for every harness
mise run agents-setup

echo "Done. Run 'pi' then '/login' to authenticate."
