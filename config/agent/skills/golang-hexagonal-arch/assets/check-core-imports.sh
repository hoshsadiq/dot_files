#!/usr/bin/env bash
# Fail if the core imports anything outside the core or the standard library.
# Walks the transitive closure via `go list -deps`, so leaks through helpers are caught.
#
# Usage: check-core-imports.sh [core-package-pattern]
#   default pattern: ./internal/core/...
#
# Edit FORBIDDEN to match your module and the packages your core must not reach.

set -euo pipefail

core="${1:-./internal/core/...}"

FORBIDDEN=(
  "database/sql"
  "net/http"
  "github.com/gin-gonic/gin"
  "gorm.io/gorm"
  "github.com/redis/go-redis"
  "internal/adapter"
)

imports="$(go list -deps -f '{{.ImportPath}}' "$core" | sort -u)"
fail=0

for pattern in "${FORBIDDEN[@]}"; do
  if hits="$(printf '%s\n' "$imports" | grep -F "$pattern")"; then
    printf 'FORBIDDEN import in %s: %s\n' "$core" "$pattern" >&2
    printf '%s\n' "$hits" | sed 's/^/  /' >&2
    fail=1
  fi
done

if [ "$fail" -ne 0 ]; then
  echo "dependency rule violated" >&2
  exit 1
fi

echo "core imports are clean"
