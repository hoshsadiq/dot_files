#!/usr/bin/env bash
set -euo pipefail

name="${1:-}"
if [ -z "$name" ]; then
  echo "usage: herdr-new-session.sh <name>" >&2
  exit 1
fi

env -u HERDR_ENV /Applications/Ghostty.app/Contents/MacOS/ghostty -e herdr --session "$name" &
disown
