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

A sandbox holds no credential. It holds one placeholder string, the proxy CA, and
just enough settings to point `git` and `gh` at a proxy on the host. That proxy
reads the real GitHub token and swaps it in at egress.

### One proxy for every sandbox

`mise run proxy:start` starts a single iron-proxy on the host, and nothing stops
it but the operator or a reboot. It is not tied to a session, so a second repo
and a second container join the same process with no registration anywhere.

The listener binds `127.0.0.1:8899` and nothing else. A container still reaches
it, because the podman VM forwards `host.containers.internal` to the host's
loopback. The host's LAN address refuses the connection, which matters more than
it used to: this process holds the real token and honours one shared placeholder.

It forwards only to `github.com` and `api.github.com`, from
`config/iron-proxy/proxy.yaml`, and only ever with the placeholder replaced.

### What the sandbox gets

One variable per bash call, and one file at container creation:

| Where | What |
| --- | --- |
| `GH_TOKEN` | the placeholder, because gh and its credential helper read it |
| `/home/dev/.config/git/config` | mounted read-only from the session scratch directory, holding every proxy setting git needs |

The git config holds three things, all scoped to `github.com`:

```
[credential]                       helper =            # reset whatever the host gitconfig set
[credential "https://github.com"]   helper = !gh auth git-credential
[http "https://github.com"]         proxy = http://host.containers.internal:8899
                                   sslCAInfo = /home/dev/.config/iron-proxy/ca.crt
```

git reads that file after `~/.gitconfig`, because it is the XDG global config, so
its url-scoped entries win where both speak. There is no `HTTPS_PROXY` and no
`SSL_CERT_FILE`. A global proxy would put every other https client in the sandbox
behind the allowlist, so one stale entry would read as a network outage for a
toolchain. Scoping keeps the blast radius on the credential path.

`gh` takes its proxy from the environment alone and has no config for it, so the
image ships `/usr/local/bin/gh`, a wrapper that reads `http.https://github.com.proxy`
and `sslCAInfo` out of the same git config, sets them for its own process and
execs `/usr/bin/gh`. Unset, it exits non-zero with a message rather than dialling
out, because a silent direct connection would send the placeholder to GitHub and
return a 401 nobody can explain. `/usr/local/bin` leads `PATH` so this wrapper
wins over a mise shim that a repo's `mise.toml` might install.

The variable rides on each `podman exec` rather than sitting on the container,
because the toolchain install at session start must reach the network directly.
Provisioning is the one step a dead proxy must not break. The git config is
written once, before the container exists, so a CA or placeholder regenerated
later needs the container recreated to take effect.

Nothing is emitted unless the CA resolves to a mountable file, and the running
container is then checked for two things: that mount, and a `gh` that resolves to
`/usr/local/bin/gh`. A container older than the mount or the image keeps both of
its old facts, so it gets a warning naming the rebuild and the removal instead of
a `SSL_CERT_FILE` pointing at nothing or a `gh` that dials out. Half a proxy is
worse than none.

`gh` ships in the image, so git finds its credential helper in a scratch checkout
that declares no tools. A repo that declares gh in its own `mise.toml` gets a
shim the wrapper still beats, because `/usr/local/bin` leads `PATH`.

### What a sandbox can do to the operator's GitHub account

This is the part to read before trusting the setup. A sandbox holds the
operator's full GitHub authority for `github.com` and `api.github.com`. Not read
access to a repository, not a subset of it: whatever `gh auth token` returns.
That includes write access to organisation repositories, repository settings and
deploy keys. Any sandbox on this machine can use it without registering
anything, because one proxy serves them all and the placeholder is the whole of
the credential.

Three things bound that, and none of them is a scope.

- The placeholder works only against the proxy on this machine. Published or
  copied anywhere else, it reaches nothing, because no other proxy knows it.
- Rotating it revokes a leaked copy in one step. Delete the placeholder file and
  run `mise run proxy:start`, which generates a new one and restarts. Running
  sessions keep the dead value until pi restarts, so new sessions get the new
  path and old ones lose it.
- The committed files hold no placeholder. `mise run proxy:ca` generates it on
  this machine, and the policy in the repository carries `__PLACEHOLDER__` where
  it goes. Evidence and scratch under `.omo/` is written on this machine, and it
  redacts the value.

A fine-grained token, scoped to the repositories agents actually need, would
replace this with a deliberately small authority. That is the follow-up. Until
then the statement above is the accurate one, and no part of this design narrows
it.

### The placeholder is shared

One placeholder for the service, not one per container, generated once per
machine. Any sandbox can use it, for `github.com` and `api.github.com` and
nowhere else, because the allowlist denies everything else and nothing else in
the sandbox is proxied at all. It is a bearer secret in the weak sense. It is
worthless outside the proxy, it reaches no other host, and rotating it means
deleting one file and restarting the proxy.

### Substitution, not synthesis

git is given `gh` as its credential helper, so git sends
`Authorization: Basic base64(x-access-token:<placeholder>)`. iron-proxy decodes
HTTP Basic before substituting, so the real token lands in the header GitHub
expects without the proxy knowing that git exists. `gh` sends the same
placeholder as a bearer token.

Rules carry `require_tls: true`, so a plain HTTP request never matches and the
token never enters cleartext.

`require` is deliberately off, for one reason. git asks github.com who it is with
no Authorization header at all, and a `require` rejection would answer GitHub's
401 challenge with a 403 that git cannot recover from. A request with no
placeholder is therefore forwarded untouched, not filled in: substitution only
replaces a value the client actually sent.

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

No sandbox has remote git or gh. There is no fallback: git and gh run inside the
container, their proxy settings point at a closed port, the gh wrapper still
refuses to go direct, and nothing on the host is consulted at any point.

### What this does not cover

SSH remotes. A remote of the form `git@github.com:owner/repo` uses ssh, which the
proxy refuses as a non-HTTP protocol, and the container holds no key. HTTPS
remotes only. An `insteadOf` rule rewriting github.com to ssh would leave the
credential path unused, though the sandbox only reads the host's top-level
gitconfig, whose include of the dotfiles repo does not resolve inside it.

`gh` subcommands that leave the API host. `gh release download` and
`gh run download` reach `objects.githubusercontent.com`, archive downloads
redirect to `codeload.github.com`, and gists live on `gist.github.com`. All of
them are refused, because the allowlist is two hosts and refusing is the safe
direction.

Egress. This is a credential path, not a boundary. A sandbox reaches any host it
wants, directly, and that is deliberate: the proxy exists to keep the token off
the container, not to police what the container does.

### Scaffolding, and what moves later

The wrapper is scaffolding of a kind. `gh` is the one tool that cannot be scoped
by url, so the scope is bought with a process wrapper and a PATH ordering. If gh
ever grows per-host proxy settings, the wrapper and this paragraph both go.

The sandbox also gets an unused copy of iron-proxy, because `mise.toml` installs
it for the workspace and the workspace is what the container installs. It costs
a download and does nothing until something needs to test the policy from inside.
The same file also installs a mise `gh` that the wrapper shadows, so a repo
declaring gh gets the image's copy on the credential path.

What stays on the host for good: the proxy process, the CA private key, the
token read, and the four `proxy:*` tasks. None of it is agent code. A sandbox
command can ask the proxy for a token and can never read one.

## Tasks

The four `proxy:*` tasks are scripts under `mise/tasks/proxy/`, which mise
registers by directory. The sandbox tasks stay inline in `mise.toml`.

Build the image once before the first session, otherwise bash refuses because
`--pull never` finds nothing.

- `mise run sandbox:build` builds the image named in `config.json`
- `mise run sandbox:stats` shows memory, cpu and pids per sandbox container
- `mise run sandbox:prune` removes exited containers and dangling sandbox volumes
- `mise run proxy:ca` generates the CA and the placeholder this machine uses, once
- `mise run proxy:start` starts the shared proxy, or reports it already running
- `mise run proxy:stop` stops it, which leaves every sandbox without remote git
- `mise run proxy:status` reports its pid and url
