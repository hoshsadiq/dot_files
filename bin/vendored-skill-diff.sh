#!/usr/bin/env bash
#
# Compare every vendored skill against the upstream copy recorded in its frontmatter.
#
# Most vendored skills record their origin in metadata, in one of two dialects:
#
#   metadata:
#     vendored-from: https://github.com/owner/repo   (or github-repo:)
#     vendored-path: skills/python/packaging          (or github-path:)
#     vendored-ref:  3b6df810641a8ad8e237d8400c5d95e2f66cf2c5  (or github-ref:)
#
# The Go skills use the github-* keys and the Python ones use vendored-*. Both are read.
# A skill that names a repo without a pinned ref is skipped and counted, so a skip is not
# proof that a skill has no upstream.
#
# What it checks:
#   * the SKILL.md body, meaning everything after the frontmatter, is diffed and printed
#   * a supporting file that differs from upstream is diffed and printed
#   * a file present here with no upstream counterpart is reported, for directory skills
#     and single-file skills alike
#
# The frontmatter always differs, so it is stripped before comparing and never
# reported. A difference is printed for review rather than judged, because the edits
# made at vendoring time are deliberate: pointer lines, retargeted links and de-branded
# names. Pass --quiet to print counts only.
#
# Exit codes:
#   0  no differences found
#   1  a difference was found, a requested skill name matched nothing, nothing was
#      checked at all, bash is older than 4.4, a skills directory is missing, or a
#      required tool is absent
#   2  usage error
#
# Usage:
#   vendored-skill-diff.sh                  every vendored skill in the hub
#   vendored-skill-diff.sh python-packaging one or more skills, by directory name
#   vendored-skill-diff.sh --quiet
#   vendored-skill-diff.sh --skills-dir /path/to/skills
#
# Prerequisites: bash 4.4+, curl, tar, awk, diff, cmp, find, sed, and shasum or sha256sum.

set -Eeuo pipefail

# macOS ships bash 3.2 as /bin/bash. Fail with a message rather than a syntax error from a
# 4.x option.
if [ "${BASH_VERSINFO[0]}" -lt 4 ] || { [ "${BASH_VERSINFO[0]}" -eq 4 ] && [ "${BASH_VERSINFO[1]}" -lt 4 ]; }; then
  printf 'needs bash 4.4 or newer, found %s. Try: %s\n' "${BASH_VERSION}" "$(command -v bash)" >&2
  exit 1
fi

shopt -s inherit_errexit
trap 'printf "aborted at %s line %s\n" "${BASH_SOURCE[0]}" "$LINENO" >&2' ERR

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
readonly SCRIPT_DIR
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd -P)"
readonly REPO_ROOT

SKILLS_DIR="$REPO_ROOT/config/agent/skills"
QUIET=0
WANTED=()

usage() {
  # The whole leading comment block, however long it grows. The exit rule comes first
  # because sub() rewrites the record the second rule would then match on.
  awk 'NR>1 && !/^#/ {exit} NR>1 {sub(/^# ?/, ""); print}' "${BASH_SOURCE[0]}"
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --quiet) QUIET=1; shift ;;
    --skills-dir) [ $# -ge 2 ] || { printf '%s\n' '--skills-dir needs a path' >&2; usage; }; SKILLS_DIR="$2"; shift 2 ;;
    -h|--help) usage ;;
    -*) printf 'unknown option: %s\n' "$1" >&2; usage ;;
    *) WANTED+=("$1"); shift ;;
  esac
done

for tool in curl tar awk diff cmp find sed; do
  command -v "$tool" >/dev/null || { printf 'missing required tool: %s\n' "$tool" >&2; exit 1; }
done
if ! command -v shasum >/dev/null && ! command -v sha256sum >/dev/null; then
  printf 'missing required tool: shasum or sha256sum\n' >&2; exit 1
fi

sha256() {
  if command -v shasum >/dev/null; then shasum -a 256; else sha256sum; fi
}

# Values that come from frontmatter or from an upstream tree reach the terminal through
# this, so a crafted value cannot rewrite the screen.
vis() {
  printf '%s' "$1" | cat -v
}

if [ ! -d "$SKILLS_DIR" ]; then
  printf 'not a skills directory: %s\n' "$SKILLS_DIR" >&2
  exit 1
fi

WORK="$(mktemp -d)"
trap 'rm -rf -- "$WORK"' EXIT

# One tarball per repo and ref, unpacked once and reused by every skill in that group.
# The cache directory is named from a hash of the two, never from the ref itself, so a
# crafted ref cannot escape the temporary directory. Both fields are rejected outright
# when they contain a traversal or an absolute path.
fetch_group() {
  local repo=$1 ref=$2 slug dest url key
  case "$ref" in *..*|/*|"") printf 'FAIL  refusing ref: %s\n' "$(vis "$ref")" >&2; return 1 ;; esac
  slug="$(printf '%s' "$repo" | sed -E 's#https?://github\.com/##; s#\.git$##')"
  # Anything that still looks like a URL after stripping github.com is another host.
  case "$slug" in *://*|*..*|/*|"") printf 'FAIL  refusing repo: %s\n' "$(vis "$repo")" >&2; return 1 ;; esac
  key="$(printf '%s-%s' "$slug" "$ref" | sha256 | cut -c1-16)"
  dest="$WORK/$key"
  if [ ! -d "$dest" ]; then
    mkdir -p -- "$dest"
    url="https://codeload.github.com/$slug/tar.gz/$ref"
    if ! curl -fsSL --max-time 120 --max-filesize 20000000 --proto '=https' --proto-redir '=https' "$url" | tar -xz -C "$dest" --strip-components=1; then
      printf 'FAIL  could not fetch %s at %s\n' "$(vis "$slug")" "$(vis "$ref")" >&2
      return 1
    fi
  fi
  printf '%s\n' "$dest"
}

field() {
  awk 'NR==1{next} /^---$/{exit} {print}' "$1" | sed -n "s/^[[:space:]]*$2: //p" | head -1
}

# Everything after the closing frontmatter delimiter, with leading blank lines dropped
# so that an inserted blank line is not reported as a difference. Only the vendored copy
# carries frontmatter; an upstream file is normalised with norm().
body() {
  awk 'f{print} /^---$/{c++; if(c==2) f=1}' "$1" | norm
}

norm() {
  awk 'NF{p=1} p'
}

# Compare two already-normalised files and count the difference as a review item.
report_diff() {
  local name=$1 label=$2 upstream=$3 vendored=$4 lines
  lines=$(diff "$upstream" "$vendored" | grep -c '^[<>]' || true)
  if [ "$lines" -gt 0 ]; then
    differs=$((differs + 1))
    skill_has_diff=1
    if [ "$QUIET" -eq 0 ]; then
      printf '\n%s differs: %s (%s lines)\n' "$(vis "$label")" "$name" "$lines"
      # head closes the pipe, so the pipeline's status is not the interesting part here.
      # The bytes are already normalised upstream of report_diff for the file contents.
      diff "$upstream" "$vendored" | grep '^[<>]' | head -20 | cat -v || true
    fi
  fi
}

# Report any file sitting beside the vendored copy that upstream does not have. Passing an
# empty upstream directory means every local file counts, which is the case for a
# single-file skill.
report_local_only() {
  local name=$1 dir=$2 upstream_dir=$3 rel
  while IFS= read -r -d '' rel; do
    if [ ! -e "$upstream_dir/${rel#./}" ]; then
      differs=$((differs + 1))
      skill_has_diff=1
      [ "$QUIET" -eq 0 ] && printf '\nlocal-only file: %s/%s\n' "$name" "$(vis "${rel#./}")"
    fi
  done < <(cd "$dir" && find . -type f ! -name SKILL.md -print0)
}

# One tally per skill, however many difference items it produced.
count_skill() {
  if [ "$skill_has_diff" -eq 1 ]; then
    skills_with_diff=$((skills_with_diff + 1))
    skill_has_diff=0
  fi
}

read_skill_dirs() {
  local dirs=() dir name want
  while IFS= read -r -d '' dir; do
    name="$(basename "$dir")"
    if [ ${#WANTED[@]} -eq 0 ]; then
      dirs+=("$dir")
      continue
    fi
    for want in "${WANTED[@]}"; do
      if [ "$want" = "$name" ]; then dirs+=("$dir"); break; fi
    done
  done < <(find "$SKILLS_DIR" -maxdepth 1 -mindepth 1 -type d -print0 | sort -z)
  printf '%s\n' "${dirs[@]+"${dirs[@]}"}"
}

# Read the list into an array rather than looping on a stream, so a command inside the
# loop that reads stdin cannot swallow the remaining skills.
mapfile -t skill_dirs < <(read_skill_dirs)

# A name that matched nothing is a typo or a rename, not a clean run.
if [ ${#WANTED[@]} -gt 0 ]; then
  for want in "${WANTED[@]}"; do
    found=0
    for dir in "${skill_dirs[@]}"; do
      [ "$(basename "$dir")" = "$want" ] && { found=1; break; }
    done
    if [ "$found" -eq 0 ]; then
      printf 'no such skill under %s: %s\n' "$SKILLS_DIR" "$(vis "$want")" >&2
      exit 1
    fi
  done
fi

checked=0
skipped=0
differs=0
skills_with_diff=0
skill_has_diff=0
hard=0

for dir in "${skill_dirs[@]}"; do
  [ -n "$dir" ] || continue
  name="$(basename "$dir")"
  file="$dir/SKILL.md"
  [ -f "$file" ] || continue

  repo="$(field "$file" vendored-from)"; [ -n "$repo" ] || repo="$(field "$file" github-repo)"
  path="$(field "$file" vendored-path)"; [ -n "$path" ] || path="$(field "$file" github-path)"
  ref="$(field "$file" vendored-ref)";   [ -n "$ref" ]  || ref="$(field "$file" github-ref)"

  if [ -z "$repo" ] || [ -z "$ref" ]; then
    skipped=$((skipped + 1))
    [ "$QUIET" -eq 0 ] && printf 'skip  %s (no upstream recorded)\n' "$name"
    continue
  fi

  # A recorded path is joined onto the extraction root, so reject one that could climb
  # out of it before anything is fetched or walked.
  case "$path" in *..*|/*|"") printf 'FAIL  %s: refusing recorded path: %s\n' "$name" "$(vis "$path")" >&2; hard=$((hard + 1)); continue ;; esac

  root="$(fetch_group "$repo" "$ref")" || { hard=$((hard + 1)); continue; }
  src="$root/$path"

  if [ ! -e "$src" ]; then
    printf 'FAIL  %s: recorded path not in the upstream tree: %s\n' "$name" "$(vis "$path")" >&2
    hard=$((hard + 1))
    continue
  fi

  checked=$((checked + 1))

  if [ -f "$src" ]; then
    # Single-file skill: upstream carries no frontmatter of its own.
    norm < "$src" > "$WORK/upstream.txt"
    body "$file" > "$WORK/vendored.txt"
    report_diff "$name" body "$WORK/upstream.txt" "$WORK/vendored.txt"
    report_local_only "$name" "$dir" ""
    count_skill
    continue
  fi

  while IFS= read -r -d '' rel; do
    target="$dir/${rel#./}"
    if [ ! -f "$target" ]; then
      printf 'FAIL  %s: vendored file missing: %s\n' "$name" "$(vis "${rel#./}")" >&2
      hard=$((hard + 1))
      continue
    fi
    # A change to a supporting file is reported, not judged. Vendoring retargets some
    # of them by design, so a human decides whether a difference is intended.
    if ! cmp -s "$src/${rel#./}" "$target"; then
      report_diff "$name" "supporting file ${rel#./}" "$src/${rel#./}" "$target"
    fi
  done < <(cd "$src" && find . -type f ! -name SKILL.md -print0)

  report_local_only "$name" "$dir" "$src"

  body "$src/SKILL.md" > "$WORK/upstream.txt"
  body "$file" > "$WORK/vendored.txt"
  report_diff "$name" body "$WORK/upstream.txt" "$WORK/vendored.txt"
  count_skill
done

printf '\nchecked %s skill(s), %s with no upstream, %s difference item(s) in %s skill(s), %s hard failure(s)\n' \
  "$checked" "$skipped" "$differs" "$skills_with_diff" "$hard"

# Nothing checked is not a clean run: the tool did not do its job.
if [ "$checked" -eq 0 ]; then
  printf 'no vendored skill found under %s, so nothing was checked\n' "$SKILLS_DIR" >&2
  exit 1
fi

[ $((differs + hard)) -eq 0 ] || exit 1
exit 0
