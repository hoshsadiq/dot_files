#!/usr/bin/env bash
#
# Copy Apple's AdditionalDocumentation out of the installed Xcode.
#
# Xcode ships first-party reference docs inside
#   Xcode.app/Contents/PlugIns/IDEIntelligenceChat.framework/Resources/AdditionalDocumentation
# They change with every Xcode release, so this skill generates them instead of storing
# them. The SKILL.md beside this script is ours and lives in git.
#
# Usage:
#   extract-docs.sh                  find Xcode in /Applications and copy the docs
#   extract-docs.sh --xcode PATH     use a specific Xcode.app
#   extract-docs.sh --docs PATH      point straight at AdditionalDocumentation
#   extract-docs.sh --force          copy even when docs/ already has files
#   extract-docs.sh --check          report whether docs are present, exit 1 if not
#
# Exit codes: 0 done, 1 Xcode or the docs are missing, 2 usage.
# Verified on macOS with bash 5 and BSD tools.

set -Eeuo pipefail
shopt -s inherit_errexit nullglob
IFS=$'\n\t'
trap 'printf "aborted at %s line %s\n" "${BASH_SOURCE[0]}" "$LINENO" >&2' ERR

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
readonly DOCS_DIR="$SCRIPT_DIR/docs"
readonly META_FILE="$SCRIPT_DIR/metadata/sources.json"
readonly RELATIVE_DOCS="Contents/PlugIns/IDEIntelligenceChat.framework/Resources/AdditionalDocumentation"
readonly VERSIONED_DOCS="Contents/PlugIns/IDEIntelligenceChat.framework/Versions/A/Resources/AdditionalDocumentation"

usage() {
  awk 'NR>1 && !/^#/ {exit} NR>1 {sub(/^# ?/, ""); print}' "${BASH_SOURCE[0]}"
  exit 2
}

FORCE=0
CHECK=0
XCODE=""
DOCS=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --xcode) [[ $# -ge 2 ]] || { printf '%s\n' '--xcode needs a path' >&2; usage; }; XCODE="$2"; shift 2 ;;
    --docs) [[ $# -ge 2 ]] || { printf '%s\n' '--docs needs a path' >&2; usage; }; DOCS="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --check) CHECK=1; shift ;;
    -h|--help) usage ;;
    *) printf 'unknown option: %s\n' "$1" >&2; usage ;;
  esac
done

for tool in find cp awk wc date; do
  command -v "$tool" >/dev/null || { printf 'missing required tool: %s\n' "$tool" >&2; exit 1; }
done

installed_count() {
  local files=()
  if [[ -d "$DOCS_DIR" ]]; then
    mapfile -t files < <(find "$DOCS_DIR" -maxdepth 1 -name '*.md' -type f -print)
  fi
  printf '%s' "${#files[@]}"
}

if [[ "$CHECK" -eq 1 ]]; then
  count="$(installed_count)"
  if [[ "$count" -gt 0 ]]; then
    printf '%s docs present\n' "$count"
    exit 0
  fi
  printf 'no docs in %s\n' "$DOCS_DIR" >&2
  exit 1
fi

if [[ "$FORCE" -eq 0 ]] && [[ "$(installed_count)" -gt 0 ]]; then
  printf 'docs already present (%s files), leaving them alone\n' "$(installed_count)"
  exit 0
fi

# Where the docs live, in order of preference: an explicit path, then a named Xcode,
# then whatever Xcode is installed.
find_docs() {
  local candidate
  local -a roots=()

  if [[ -n "$DOCS" ]]; then
    printf '%s\n' "$DOCS"
    return 0
  fi

  if [[ -n "$XCODE" ]]; then
    roots+=("$XCODE")
  else
    for candidate in /Applications/Xcode.app /Applications/Xcode-beta.app; do
      [[ -d "$candidate" ]] && roots+=("$candidate")
    done
  fi

  for candidate in "${roots[@]+"${roots[@]}"}"; do
    if [[ -d "$candidate/$RELATIVE_DOCS" ]]; then
      printf '%s\n' "$candidate/$RELATIVE_DOCS"
      return 0
    fi
    if [[ -d "$candidate/$VERSIONED_DOCS" ]]; then
      printf '%s\n' "$candidate/$VERSIONED_DOCS"
      return 0
    fi
  done

  # Last resort: an Xcode installed somewhere else under /Applications.
  candidate="$(find /Applications -maxdepth 4 -name AdditionalDocumentation -type d -print 2>/dev/null | head -1)"
  if [[ -n "$candidate" ]]; then
    printf '%s\n' "$candidate"
    return 0
  fi
  return 1
}

if ! SOURCE_DOCS="$(find_docs)"; then
  printf 'no Xcode documentation found. Install Xcode, or pass --docs <path>\n' >&2
  exit 1
fi

if [[ ! -d "$SOURCE_DOCS" ]]; then
  printf 'not a directory: %s\n' "$SOURCE_DOCS" >&2
  exit 1
fi

mkdir -p -- "$DOCS_DIR" "$(dirname -- "$META_FILE")"

sources=()
mapfile -t sources < <(find "$SOURCE_DOCS" -maxdepth 1 -name '*.md' -type f -print)
if [[ ${#sources[@]} -eq 0 ]]; then
  printf 'no .md files under %s\n' "$SOURCE_DOCS" >&2
  exit 1
fi

for doc in "${sources[@]}"; do
  cp -f -- "$doc" "$DOCS_DIR/"
done

XCODE_VERSION="$(/usr/bin/xcodebuild -version 2>/dev/null | head -1 | awk '{print $2}')" || XCODE_VERSION=""
printf '{\n  "xcode_version": "%s",\n  "extracted_at": "%s",\n  "docs_path": "%s",\n  "doc_count": %s\n}\n' \
  "${XCODE_VERSION:-unknown}" "$(date -u +"%Y-%m-%dT%H:%M:%SZ")" "$SOURCE_DOCS" "${#sources[@]}" \
  > "$META_FILE"

printf 'extracted %s doc(s) from %s\n' "${#sources[@]}" "$SOURCE_DOCS"
