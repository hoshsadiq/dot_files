#!/usr/bin/env bash
#
# footprint-compare.sh — total memory footprint of an app or CLI tool: one number, by default.
#
# Two target kinds:
#   app bundle  /Applications/Foo.app, ~/Applications/Foo.app, or a bare name that
#               resolves to one — matched by executable path under the bundle.
#   CLI tool    anything else (pi, opencode, ...) — matched by executable basename,
#               by the resolved `which` path in the command line, or by a reference
#               to the tool's dotdir (~/.<name>/), which catches daemons that were
#               reparented to launchd and are no longer reachable by tree-walking.
#
# Roots are found by walking parent ids up from every match, stopping when the
# parent no longer belongs to the target (a shell or tmux would otherwise pull the
# whole terminal into the count). Everything below each root is then collected, so
# the number covers the whole app and nothing that merely mentions its name.
#
# Some helpers are spawned by launchd rather than by the app (FinderSync plugins,
# crashpad handlers), so the walk cannot reach them: their parent never matches.
# A second pass folds them back in. A root running the bundle's own binary at
# Contents/MacOS is the app, anything else inside the bundle is a helper, and each
# helper joins the app's tree at depth two. A CLI tool gets no folding, because a
# daemon holding its dotdir is a separate session, not a child of this shell.
#
# A name can be both kinds at once (opencode ships a desktop app and a CLI);
# then both match sets are unioned.
#
# `footprint` reports phys_footprint, which excludes shared framework mappings, so the
# sum does not double-count the frameworks every Chromium helper maps.
#
# Usage:
#   footprint-compare.sh [-v|--verbose] [target ...]
#   footprint-compare.sh -v              per-process breakdown
#   footprint-compare.sh                 TIDAL vs TidalSwift
#   footprint-compare.sh --help          show this help
#
# Requires: bash 4.4+, footprint, ps (macOS).

set -Eeuo pipefail

(( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) )) || {
	printf 'requires bash 4.4+, found %s\n' "$BASH_VERSION" >&2
	exit 2
}
for cmd in footprint ps lsof; do
	command -v "$cmd" >/dev/null 2>&1 || {
		printf 'requires %s on PATH\n' "$cmd" >&2
		exit 2
	}
done

VERBOSE=0
ARGS=()

usage() {
	cat <<EOF
Usage: ${0##*/} [-v|--verbose] [target ...]

  -v, --verbose  print a per-process tree
  --help         show this help

A target is an app bundle (path, or a name found under /Applications or
\$HOME/Applications, with or without the .app suffix) or a CLI tool name.

With no arguments, compares TIDAL (official, Chromium) with TidalSwift (ours, native).
EOF
}

parse_args() {
	while (($# > 0)); do
		case "$1" in
			-v | --verbose)
				VERBOSE=1
				shift
				;;
			-h | --help)
				usage
				exit 0
				;;
			--)
				shift
				ARGS+=("$@")
				break
				;;
			-*)
				printf 'unknown option: %s\n' "$1" >&2
				usage >&2
				exit 2
				;;
			*)
				ARGS+=("$1")
				shift
				;;
		esac
	done
}

# --- process snapshot -------------------------------------------------------
# One ps call per compare(); matching and tree-walking both run off this, so the
# parent map and the match set can never disagree.

declare -A PPID_OF=() ARGS_OF=() CHILDREN_OF=()

# Process MB, and the helper root -> app root fold, both filled in per compare().
declare -A PID_MB=() HELPER_OF=()

snapshot() {
	PPID_OF=() ARGS_OF=() CHILDREN_OF=() PID_MB=() HELPER_OF=()
	local pid ppid args
	while read -r pid ppid args; do
		[[ -n $pid ]] || continue
		PPID_OF[$pid]=$ppid
		ARGS_OF[$pid]=$args
		CHILDREN_OF[$ppid]+=" $pid"
	done < <(ps -Aww -o pid=,ppid=,args=)
}

# --- matching ---------------------------------------------------------------

MATCH_BUNDLE='' # bundle path, if one resolved; argv0 under it matches
BUNDLE_MAIN=''  # the bundle's own main binary, which sets the app apart from helpers
CLI_NAME=''     # tool name
CLI_BIN=''      # resolved `which` path, if the tool is on PATH
CLI_DOTDIR=''   # ~/.<name>, if it exists

pid_matches() {
	local pid=$1 args argv0
	args=${ARGS_OF[$pid]:-}
	[[ -n $args ]] || return 1
	argv0=${args%%[[:space:]]*}
	# Bundle paths can contain spaces ("Galaxy Buds Manager"), so this compares
	# against the whole command line; argv0 would stop at the first space.
	[[ -n $MATCH_BUNDLE && $args == *"$MATCH_BUNDLE/"* ]] && return 0
	[[ ${argv0##*/} == "$CLI_NAME" ]] && return 0
	[[ -n $CLI_BIN && $args == *"$CLI_BIN"* ]] && return 0
	[[ -n $CLI_DOTDIR && $args == *"$CLI_DOTDIR/"* ]] && return 0
	return 1
}

# Highest ancestor (or the process itself) that still belongs to the target.
# Stopping at the first non-matching parent keeps a shell or tmux from becoming
# the "root" of a CLI tool running inside it.
root_of() {
	local pid=$1 ppid
	while ppid=${PPID_OF[$pid]:-0} && ((ppid > 1)) && pid_matches "$ppid"; do
		pid=$ppid
	done
	printf '%s\n' "$pid"
}

descendants() {
	local pid=$1 child
	printf '%s\n' "$pid"
	for child in ${CHILDREN_OF[$pid]:-}; do
		descendants "$child"
	done
}

declare -A CWD_OF=()

# One lsof for the whole tree, not one per row. Processes that exit between the
# ps snapshot and this call simply get no cwd.
snapshot_cwds() {
	local pid='' line joined
	CWD_OF=()
	(($# > 0)) || return 0
	joined=$(IFS=, && printf '%s' "$*")
	while IFS= read -r line; do
		case $line in
			p*) pid=${line#p} ;;
			n*) [[ -n $pid ]] && CWD_OF[$pid]=${line#n} ;;
		esac
	done < <(lsof -a -d cwd -Fn -p "$joined" 2>/dev/null)
}

# Every pid in a root's tree, folded helpers included, so the cwd lookup is one call.
snapshot_tree_cwds() {
	local pid h
	local -a pids=()
	while IFS= read -r pid; do
		pids+=("$pid")
	done < <(descendants "$1")
	for h in "${!HELPER_OF[@]}"; do
		[[ ${HELPER_OF[$h]} == "$1" ]] || continue
		while IFS= read -r pid; do
			pids+=("$pid")
		done < <(descendants "$h")
	done
	((${#pids[@]} > 0)) && snapshot_cwds "${pids[@]}"
}

# Children of a node, plus any helper root folded onto it. The prefix carries the
# ancestors' lanes and the branch is this node's own, which is what keeps a lane
# running under a parent that still has siblings.
render_children() {
	local pid=$1 prefix=$2
	local -a kids=()
	local k branch next total=0 i=0 cwd
	read -ra kids <<<"${CHILDREN_OF[$pid]:-}"
	for k in "${!HELPER_OF[@]}"; do
		[[ ${HELPER_OF[$k]} == "$pid" ]] && kids+=("$k")
	done
	total=${#kids[@]}
	for k in "${kids[@]:-}"; do
		[[ -n $k ]] || continue
		i=$((i + 1))
		if ((i == total)); then
			branch='└ '
			next="${prefix}  "
		else
			branch='├ '
			next="${prefix}│ "
		fi
		cwd=''
		[[ -n ${CWD_OF[$k]:-} && ${CWD_OF[$k]} != / ]] && cwd="  ${CWD_OF[$k]/#"$HOME"/\~}"
		printf '%s%s%7s  %5s MB  %s%s%s\n' "$prefix" "$branch" "$k" "${PID_MB[$k]:-0}" \
			"${ARGS_OF[$k]:0:60}" "${HELPER_OF[$k]:+ (launchd)}" "$cwd"
		render_children "$k" "$next"
	done
}

footprint_mb() {
	local mb
	mb=$(footprint -p "$1" 2>/dev/null | sed -n 's/.*phys_footprint: \([0-9]*\) MB.*/\1/p' | head -1) || mb=""
	printf '%s' "${mb:-0}"
}

# Working directory of a process, with $HOME shortened to ~. Identifies which
# project a session belongs to. Empty when there is nothing useful to say
# (launchd-spawned apps sit at /).
cwd_of() {
	local cwd
	cwd=$(lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1) || cwd=""
	[[ -n $cwd && $cwd != / ]] || return 0
	printf '%s' "${cwd/#$HOME/\~}"
}

# A bare name resolves against the usual install locations, so "Zen", "Zen.app"
# and a full bundle path all work. Prints nothing if no bundle exists.
resolve_bundle() {
	local arg=$1 dir
	case $arg in
		/*)
			[[ -d ${arg%.app}.app ]] && printf '%s\n' "${arg%.app}.app"
			[[ -d $arg ]] && printf '%s\n' "$arg"
			return
			;;
	esac
	for dir in /Applications "$HOME/Applications"; do
		if [[ -d $dir/${arg%.app}.app ]]; then
			printf '%s\n' "$dir/${arg%.app}.app"
			return
		fi
	done
}

compare() {
	local label=$1 arg=$2
	local bundle total=0 pid mb count word root cwd
	local -a roots=()
	local -A root_seen=()

	bundle=$(resolve_bundle "$arg")
	MATCH_BUNDLE=${bundle%/}
	CLI_NAME=${arg##*/}
	CLI_NAME=${CLI_NAME%.app}
	CLI_BIN=$(command -v -- "$CLI_NAME" 2>/dev/null || true)
	[[ -n $CLI_BIN ]] && CLI_BIN=$(readlink -f "$CLI_BIN")
	CLI_DOTDIR="$HOME/.$CLI_NAME"
	[[ -d $CLI_DOTDIR ]] || CLI_DOTDIR=''
	BUNDLE_MAIN=''
	[[ -n $MATCH_BUNDLE ]] && BUNDLE_MAIN="$MATCH_BUNDLE/Contents/MacOS/$(basename "$MATCH_BUNDLE" .app)"

	snapshot

	# Group every match under its root; each root is a separate instance (a live
	# session, or a daemon whose session already exited). Subprocesses fold into
	# the instance that spawned them via the descendant walk below.
	for pid in "${!ARGS_OF[@]}"; do
		pid_matches "$pid" || continue
		root=$(root_of "$pid")
		root_seen[$root]=1
	done

	if ((${#root_seen[@]} == 0)); then
		printf '%-30s %s\n' "$label" "(not running)"
		return
	fi

	roots=("${!root_seen[@]}")
	local -A ROOT_TOTAL=() ROOT_COUNT=() TREE_TOTAL=() TREE_COUNT=()
	for root in "${roots[@]}"; do
		total=0 count=0
		while IFS= read -r pid; do
			mb=$(footprint_mb "$pid")
			PID_MB[$pid]=$mb
			total=$((total + mb))
			count=$((count + 1))
		done < <(descendants "$root")
		ROOT_TOTAL[$root]=$total
		ROOT_COUNT[$root]=$count
	done

	# A root running the bundle's own binary is the app. Everything else inside the
	# bundle was started by launchd, out of the walk's reach, so it folds onto the
	# app instead of counting as a second instance. CLI tools keep every root.
	local -a primaries=() helpers=() tops=()
	local home=''
	if [[ -n $BUNDLE_MAIN ]]; then
		for root in "${roots[@]}"; do
			if [[ ${ARGS_OF[$root]%%[[:space:]]*} == "$BUNDLE_MAIN" ]]; then
				primaries+=("$root")
			else
				helpers+=("$root")
			fi
		done
		# The app itself is not running, only a helper. Nothing to fold onto.
		if ((${#primaries[@]} == 0)); then
			primaries=("${roots[@]}")
			helpers=()
		fi
		if ((${#helpers[@]} > 0)); then
			for root in "${primaries[@]}"; do
				[[ -n $home && ${ROOT_TOTAL[$root]} -le ${ROOT_TOTAL[$home]} ]] && continue
				home=$root
			done
			for root in "${helpers[@]}"; do
				HELPER_OF[$root]=$home
			done
		fi
	else
		primaries=("${roots[@]}")
	fi
	tops=("${primaries[@]}")

	for root in "${tops[@]}"; do
		total=${ROOT_TOTAL[$root]} count=${ROOT_COUNT[$root]}
		for pid in "${!HELPER_OF[@]}"; do
			[[ ${HELPER_OF[$pid]} == "$root" ]] || continue
			total=$((total + ROOT_TOTAL[$pid]))
			count=$((count + ROOT_COUNT[$pid]))
		done
		TREE_TOTAL[$root]=$total
		TREE_COUNT[$root]=$count
	done

	# Verbose prints the trees already, so the per-root summary below would only
	# repeat the same numbers. A single target still gets its cwd, on the TOTAL row.
	if ((VERBOSE == 1)); then
		for root in "${tops[@]}"; do
			word=$( ((TREE_COUNT[$root] == 1)) && printf 'process' || printf 'processes' )
			cwd=$(cwd_of "$root")
			snapshot_tree_cwds "$root"
			printf '  %7s  %5s MB  %s%s\n' "$root" "${PID_MB[$root]:-0}" "${ARGS_OF[$root]:0:70}" "${cwd:+  $cwd}"
			render_children "$root" '         '
			printf '  %7s  %-12s %5s MB  TOTAL (pid %s, %s %s)\n' '' '' "${TREE_TOTAL[$root]}" \
				"$root" "${TREE_COUNT[$root]}" "$word"
		done
		return
	fi

	# One instance: keep the single summary line. Several: one line each,
	# largest first. Folded helpers already sit inside their app's total.
	if ((${#tops[@]} == 1)); then
		root=${tops[0]}
		cwd=$(cwd_of "$root")
		word=$( ((TREE_COUNT[$root] == 1)) && printf 'process' || printf 'processes' )
		printf '%-30s %5s MB  (%s %s, pid %s%s)\n' "$label" "${TREE_TOTAL[$root]}" "${TREE_COUNT[$root]}" "$word" "$root" "${cwd:+, $cwd}"
	else
		for root in "${tops[@]}"; do
			printf '%s\t%s\t%s\n' "${TREE_TOTAL[$root]}" "$root" "${TREE_COUNT[$root]}"
		done | sort -rn | while IFS=$'\t' read -r total root count; do
			word=$( ((count == 1)) && printf 'process' || printf 'processes' )
			cwd=$(cwd_of "$root")
			printf '%-30s %5s MB  (%s %s%s)\n' "$label [pid $root]" "$total" "$count" "$word" "${cwd:+, $cwd}"
		done
	fi
}

main() {
	parse_args "$@"
	if ((${#ARGS[@]} > 0)); then
		for arg in "${ARGS[@]}"; do
			compare "$(basename "$arg" .app)" "$arg"
		done
	else
		compare "TIDAL (official, Chromium)" "/Applications/TIDAL.app"
		compare "TidalSwift (ours, native)" "TidalSwift.app"
	fi
}

main "$@"
