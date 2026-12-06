#!/bin/bash
set -Eeuo pipefail
IFS=$'\n\t'

# Wires PiG (pi-in-go.dev) beside pi without sharing pi's config directory.
# PiG keeps its own state under ~/.pig and never reads ~/.pi, so everything it
# needs arrives as a symlink into the hub, or as a copy for credentials.

DOT_FILES="${DOT_FILES:-$HOME/dot_files}"
PI_CONFIG="$DOT_FILES/config/pi"
PIG_CONFIG="$DOT_FILES/config/pig"
PIG_AGENT="$HOME/.pig/agent"
PI_AGENT="$HOME/.pi/agent"

log() { printf '%s\n' "$*" >&2; }

link() {
  local source="$1" target="$2"
  ln -sfn "$source" "$target"
}

# Context files are the same files pi loads.
link_context() {
  link "$DOT_FILES/config/agent/AGENTS.md" "$PIG_AGENT/AGENTS.md"
  link "$PI_CONFIG/agent/APPEND_SYSTEM.md" "$PIG_AGENT/APPEND_SYSTEM.md"
}

# models.json carries the OpenRouter routing pins, mcp.json the servers. PiG
# reads both and writes neither, so one file serves both harnesses.
link_shared_config() {
  link "$PI_AGENT/models.json" "$PIG_AGENT/models.json"
  link "$PI_AGENT/mcp.json" "$PIG_AGENT/mcp.json"
}

# One link per theme file: linking the directory itself would nest a symlink
# inside the themes directory that already exists.
link_themes() {
  local file
  for file in "$PI_CONFIG"/agent/themes/*.json; do
    link "$file" "$PIG_AGENT/themes/$(basename "$file")"
  done
}

# pi-subagents resolves role profiles from <agent-dir>/agents, so the same
# profiles serve both harnesses.
link_agent_profiles() {
  link "$PI_CONFIG/agent/agents" "$PIG_AGENT/agents"
}

# Credentials are copied, not linked: a login in either harness rewrites its own
# file, and a shared auth.json would have two writers.
seed_credentials() {
  if [ -e "$PIG_AGENT/auth.json" ] || [ ! -e "$PI_AGENT/auth.json" ]; then
    return 0
  fi
  cp "$PI_AGENT/auth.json" "$PIG_AGENT/auth.json"
  chmod 600 "$PIG_AGENT/auth.json"
}

# Leaves an existing pin alone: mise records the release it resolved, and a
# re-run must not silently move it to latest.
install_binary() {
  if command -v pig >/dev/null 2>&1 || mise which pig >/dev/null 2>&1; then
    return 0
  fi
  mise use -g github:MichaelKinsy/PiG
}

# Both extensions live in this repo. guard carries the prose budget, the
# complexity report and the skill gate, herdr puts pig panes in the herdr agent
# dashboard. Runs through mise so the script works in a shell without the mise
# shims.
install_extensions() {
  local extension
  for extension in guard herdr; do
    mise exec -- pig install "$PIG_CONFIG/agent/extensions/$extension"
  done
}

main() {
  mkdir -p "$PIG_AGENT/extensions" "$PIG_AGENT/themes"
  link_context
  link_shared_config
  link_themes
  link_agent_profiles
  seed_credentials
  install_binary
  install_extensions
  log "pig: wired $PIG_AGENT"
}

main "$@"
