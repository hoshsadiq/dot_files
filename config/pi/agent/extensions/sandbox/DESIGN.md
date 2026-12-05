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

This covers the bash boundary: container, mounts, volumes, toolchain install, the
credential proxy, and the fail-closed rule. The host command allowlist and the
file tool path policy are separate tickets and are not built here.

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
  `~/.terraform.d`, and inside `~/.config/iron-proxy` the CA key, the
  placeholder and the proxy log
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

## Credentials

A sandbox holds no credential and no placeholder. Every https request it makes
goes to one proxy on the host, and that proxy adds the GitHub token itself for the
two hosts that need it.

### One proxy, in front of everything

`mise run proxy:start` starts a single iron-proxy on the host, and nothing stops
it but the operator or a reboot. It is not tied to a session, so a second repo and
a second container join the same process with no registration anywhere.

The listener binds `127.0.0.1:8899` and nothing else. A container still reaches
it, because the podman VM forwards `host.containers.internal` to the host's
loopback. The host's LAN address refuses the connection, which matters because
this process holds the real token.

### What the sandbox gets

The proxy is container environment, set once at `podman create`:

| Variable | Value |
| --- | --- |
| `HTTPS_PROXY` | `http://host.containers.internal:8899` |
| `SSL_CERT_FILE`, `CURL_CA_BUNDLE` | the proxy CA |
| `NODE_EXTRA_CA_CERTS` | the same CA, because node ignores `SSL_CERT_FILE` |
| `REQUESTS_CA_BUNDLE` | the same CA, because pip trusts certifi |
| `GIT_SSL_CAINFO` | the same CA, for git |
| `GH_TOKEN` | `injected-by-proxy`, a flag rather than a secret |

`gh` refuses to run without a token in its environment, and the proxy overwrites
whatever it sends, so that value never leaves the machine. git needs nothing at
all: the token is added before the first request, so git is never challenged and
no credential helper runs.

Three consequences follow from intercepting everything:

- The proxy sees plaintext headers for every host the sandbox talks to, not only
  GitHub.
- With the proxy down, no sandbox has https at all. Row 7 measures it.
- A client that honours none of those variables fails closed rather than
  connecting directly, which is the right direction but looks like an outage.

The environment is set at creation, so a regenerated CA needs the container
recreated. Nothing is emitted unless the CA resolves to a mountable file, and a
running container that predates the mount is left without the proxy and told why.

### Injection, not substitution

There is no placeholder to swap, because the proxy decides what to add. Two
entries, because GitHub's surfaces disagree on the scheme and neither header
works on the other:

| Scheme | Hosts | Why |
| --- | --- | --- |
| `Basic x-access-token:<token>` | `github.com`, `gist.github.com` | `git-upload-pack` and `receive-pack` answer only to Basic |
| Basic, on `/token` only | `ghcr.io` | the registry exchange takes Basic, and the scoped bearer it returns must not be overwritten |
| `Bearer <token>` | `api.github.com`, `uploads.github.com`, `codeload.github.com`, `raw.githubusercontent.com`, `npm.pkg.github.com`, `maven.pkg.github.com`, `nuget.pkg.github.com`, `rubygems.pkg.github.com` | every one of them answers Bearer and refuses Basic for the same request |

Those were measured against the live upstreams, not assumed. `raw.githubusercontent.com`
and `codeload` return 404 anonymously and 200 with the header, and `ghcr.io/token`
returns 200 to Basic and 403 to Bearer.

`require_tls` keeps the token out of any plain HTTP request, which the proxy log
shows directly: a cleartext request matches no rule and is forwarded with no
`swapped` annotation. A host with no rule gets no header at all, so a sandbox
request to anywhere else arrives anonymous.

`objects.githubusercontent.com` deliberately has no rule. Git LFS and workflow
artifacts arrive there with a signed URL issued by the API call, so a header is
not what authenticates them.

### What a sandbox can do to the operator's GitHub account

This is the part to read before trusting the setup. A sandbox can do anything the
operator's token can do on `github.com` and `api.github.com`: read and write
repositories, change settings, add deploy keys. It cannot do it without the proxy,
and the proxy does it for any command in any sandbox on this machine, which is the
point of the design and also the extent of it.

Two things bound that, and neither is a scope.

- The token never leaves the proxy process. Nothing in a sandbox holds a secret,
  so nothing in a sandbox can be lifted to use somewhere else.
- `mise run proxy:stop` ends every sandbox's GitHub access at once, and
  `gh auth login` on the host rotates the token under it.

A fine-grained token, scoped to the repositories agents actually need, would
replace this with a deliberately small authority. That is the follow-up. Until
then the statement above is the accurate one, and no part of this design narrows
it.

### The real token

`mise run proxy:start` reads it with `gh auth token` on the host, after the
operator has logged in. It exists in two places: that shell variable and the
proxy's own environment. It is never written to a file, never placed in a
container, never passed as an argument and never logged. Rotating it means
`gh auth login`, then `mise run proxy:stop` and `mise run proxy:start`.

### Long lived, not managed

`nohup` keeps the proxy alive when the terminal that started it closes, so it
survives a logout. It does not survive a reboot, because nothing has registered
it with launchd. Bring it back with `mise run proxy:start` and check it with
`mise run proxy:status`.

### With the proxy down

No sandbox has https at all, not only remote git and gh. The proxy sits in front
of every client, so a closed port is a closed network. There is no fallback, and
nothing on the host is consulted at any point.

### What this does not cover

SSH remotes. A remote of the form `git@github.com:owner/repo` uses ssh, which the
proxy refuses as a non-HTTP protocol, and the container holds no key. HTTPS
remotes only.

Filtering. Everything is intercepted and everything is forwarded. The proxy is a
chokepoint for credentials, not a policy engine, and nothing here stops a sandbox
from reaching a host it wants.

### Scaffolding, and what moves later

The allowlist went away, and with it the idea that the proxy polices egress. It
existed to keep a placeholder out of reach, and it turned into a list every
toolchain had to be added to. Injection removes both the placeholder and the list.

The sandbox also gets an unused copy of iron-proxy, because `mise.toml` installs
it for the workspace and the workspace is what the container installs. It costs
a download and does nothing until something needs to test the policy from inside.

What stays on the host for good: the proxy process, the CA private key, the
token read, and the four `proxy:*` tasks. None of it is agent code.

## Tasks

The four `proxy:*` tasks are scripts under `mise/tasks/proxy/`, which mise
registers by directory. The sandbox tasks stay inline in `mise.toml`.

Build the image once before the first session, otherwise bash refuses because
`--pull never` finds nothing.

- `mise run sandbox:build` builds the image named in `config.json`
- `mise run sandbox:stats` shows memory, cpu and pids per sandbox container
- `mise run sandbox:prune` removes exited containers and dangling sandbox volumes
- `mise run proxy:ca` generates the CA this machine uses, once
- `mise run proxy:start` starts the shared proxy, or reports it already running
- `mise run proxy:stop` stops it, which leaves every sandbox without https
- `mise run proxy:status` reports its pid and url
