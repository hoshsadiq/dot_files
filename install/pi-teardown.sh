#!/bin/bash
set -euo pipefail

PI_DIR="$HOME/.pi"

# Only remove symlinks this repo owns; never delete a real file someone put here.
for link in \
  "$PI_DIR/agent/settings.json" \
  "$PI_DIR/agent/APPEND_SYSTEM.md" \
  "$PI_DIR/agent/AGENTS.md" \
  "$PI_DIR/agent/prompts" \
  "$PI_DIR/agent/skills" \
  "$PI_DIR/agent/agents"/*.md \
  "$PI_DIR/agent/themes/catppuccin-mocha.json" \
  "$PI_DIR/agent/themes/catppuccin-latte.json" \
  "$PI_DIR/agent/extensions/auto-router.routes.json" \
  "$PI_DIR/agent/extensions/provider-whitelist" \
  "$PI_DIR/agent/extensions/mac-system-theme"; do
  if [ -L "$link" ]; then
    rm -f "$link"
  fi
done

if command -v pi &>/dev/null; then
  for pkg in \
    npm:pi-auto-router \
    npm:@gotgenes/pi-anthropic-auth \
    npm:pi-subagents \
    npm:pi-web-access \
    npm:pi-mcp-adapter \
    npm:@juicesharp/rpiv-todo \
    npm:@juicesharp/rpiv-ask-user-question \
    npm:@cortexkit/pi-magic-context \
    npm:pi-sessions \
    npm:pi-undo-redo \
    npm:@vanillagreen/pi-qol \
    npm:@sting8k/pi-droid-styling \
    npm:pi-vimotion; do
    pi uninstall "$pkg" 2>/dev/null || true
  done
fi

echo "Symlinks and extensions removed. ~/.pi/agent/ dir preserved (sessions, auth)."
echo "To fully remove: rm -rf ~/.pi"
