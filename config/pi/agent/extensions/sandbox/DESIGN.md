# Pi sandbox boundary

A pi session that loads this extension runs every bash call inside a Podman
container capped at 1 GiB and one cpu. The `bash` tool and `!` commands share one
backend.

The boundary lives in the extension, in the pi process that loads it. A session
without it has no boundary, and neither do its children.

Inside a session that has it, every failure refuses rather than falls back. A
missing container, a missing image, a broken `config.json` or a failed start
returns an error and nothing runs on the host. A broken config still registers a
bash tool that refuses, because pi's loader would otherwise swallow the error and
leave the built-in bash in place.

## Scope

This covers the bash boundary: container, mounts, volumes, toolchain install, and
the fail-closed rule. The host command allowlist, the file tool path policy, and
iron-proxy are separate tickets and are not built here.

## One container per repo

The container name comes from the workspace path, as
`pi-sbx-<dirname>-<hash>`. Two pi processes in the same checkout resolve the same
name, so a session and its background children reach one container. Volumes
follow the same key:

| Volume | Mount | Lifetime |
| --- | --- | --- |
| `pi-sbx-cache` | `/cache` | every repo on the machine |
| `pi-sbx-mise-<repo>` | `/mise` | one repo |
| `pi-sbx-modules-<repo>` | `<workspace>/node_modules` | one repo |

The modules volume keeps a Linux install away from the operator's darwin tree.

## Container flags

Defaults live in `config.json`. A trusted repo may lower a limit in
`.pi/sandbox.json` but never raise one, and never switch the sandbox off.
`enabled: false` in `config.json`, or `PI_SANDBOX=off`, disables the extension.
Every container is created with:

- `--memory 1g --memory-swap 1g --cpus 1 --pids-limit 512`
- `--cap-drop ALL --security-opt no-new-privileges`
- `--tmpfs /tmp:rw,mode=1777`
- `--init`, so pid 1 reaps orphaned children
- `--userns=keep-id:uid=1000,gid=1000`, so files it writes belong to the host user

The image (`image/Containerfile`) carries mise and its install prerequisites. It
carries no language runtime and no linter.

## Mounts

Mounts are declared in `config.json` under `mounts.readOnly`. A trusted repo adds
its own under `mounts.repoReadOnly` in `.pi/sandbox.json`. Sources are resolved
with `realpath` on the host, so a symlinked dotfile mounts the file it points at.

A configured default that does not resolve is skipped with a warning. A repo
entry that does not resolve is an error, and the container does not start.

A source under `$HOME` keeps its shape under `/home/dev`. That is how git finds
`~/.gitconfig` and mise finds its global config.

Refusals are hard-coded and beat any config entry:

- credentials: `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.config/gh`,
  `~/.config/gcloud`, `~/.config/containers`, `~/.config/sops`, `~/.docker`,
  `~/.netrc`, `~/.npmrc`, `~/.pi/agent`, `~/.cargo/credentials.toml`,
  `~/.terraform.d`
- host caches: `~/.cache`, `~/.local/share/mise`, `~/.local/state`,
  `~/Library/Caches`
- host binaries: `/bin`, `/sbin`, `/usr`, `/lib`, `/lib64`, `/opt/homebrew`,
  `/nix`, `/etc`

A path is refused when it is a denied path, sits inside one, or contains one.
That last case is what stops a config from mounting `~` and taking every secret
with it.

A refused entry is logged to `$TMPDIR/pi-sbx-logs/<repo>.log` and reported to the
session. It is never mounted. Repo additions load only when pi trusts the project.

The container has its own `$HOME`. Everything not mounted is absent, including
the rest of the operator's dotfiles.

## Toolchains

The repo's `mise.toml` owns the toolchains, and `mise install --yes` runs once at
container start. Only tools whose config sits under the workspace are installed.
The mounted global config keeps its `[settings]`, `[env]` and `[tool_alias]`
working, and its tool pins stay on the host.

`MISE_AUTO_INSTALL=false` stops `mise exec` from drilling those pins into a repo
volume on demand.

`GOMAXPROCS` and `GOFLAGS=-p=N` come from the configured cpu count. Go would
otherwise count guest vCPUs and see the whole machine.

## Lifecycle

`ensureSandbox` creates the container when it is missing, starts it when it is
stopped, then installs tools. It runs once per session, and a second agent in the
same repo reuses the running container. Creation and `mise install` share a
host-side lock file keyed by repo path, so two sessions starting together cannot
race on a container name or write one volume at once. macOS ships no `flock(1)`,
so the lock is an exclusive create holding a pid.

A bash call never restarts a container. A stopped container produces an error
that says nothing ran on the host.

A cancelled or timed-out command gets TERM on its process group, a half second
of grace, then KILL, and the call settles only after that.

The command runs as a child of the wrapper, so its own exit code survives. A
signal death reaches the tool as 128 + signal. A command that exits 125 is passed
through too, because the container state is inspected before 125 is read as a
dead sandbox.

An existing container is reused as it is, so a changed limit or mount needs
`mise run sandbox:prune`, then a new session.

`mise run sandbox:prune` removes exited sandbox containers and volumes no
container uses, and never the shared `pi-sbx-cache`. Session shutdown leaves the
container alone, so a child session cannot remove its parent's.

## Children

A subagent child is a separate pi session in the same workspace, so it resolves
the same container name. Whether it lands in that container depends on whether
the child process loads this extension.

- Background children load ambient extensions and run in the parent's container.
  Proven: child hostname `94d7e0cccf1e` equals the parent container hostname, the
  child ran as uid 1000, and it read a marker only the parent had written.
- Foreground children are started with `--no-extensions` plus the subagent
  bootstrap. This extension does not load there, so their bash runs on the host.

The boundary lives in the child process. A parent session with no sandbox
extension loaded has unsandboxed foreground children, and nothing in this
extension can change that from the parent side.

### Forward path, proven but not applied

Add `subagentOnlyExtensions` to the agent frontmatter of every profile whose
`tools` include `bash`, pointing at the extension directory. That is seven
profiles: designer, explorer, fixer, librarian, observer, oracle, reviewer.

A throwaway profile declaring
`subagentOnlyExtensions: /Users/hoshsadiq/.pi/agent/extensions/sandbox` put a
foreground child in the parent's container: hostname `94d7e0cccf1e`, uid 1000,
and the parent's marker file visible.

`subagents.defaultSubagentOnlyExtensions` in settings.json does not do this. It
was tested in a fresh `pi -p` process with a `~` path and with an absolute path,
and the foreground child still ran on the host. Do not retry it on a guess.

The profiles live on `ba41ee2`, reachable from `gitbutler/workspace` but not from
the master base of this branch. That is why the wiring is not in this change.

## Tasks

Build the image once before the first session, otherwise bash refuses because
`--pull never` finds nothing.

- `mise run sandbox:build` builds the image named in `config.json`
- `mise run sandbox:stats` shows memory, cpu and pids per sandbox container
- `mise run sandbox:prune` removes exited containers and dangling sandbox volumes
