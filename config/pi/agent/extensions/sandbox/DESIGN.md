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
credential gateway, and the fail-closed rule. The host command allowlist and the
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
  `~/.terraform.d`, `~/.config/onecli/agent.env` (the gateway certificates
  beside it are meant to be mounted), `~/.onecli` (the managing key), and the
  stores of the CLIs the gateway serves: `~/.config/{argocd,gcx,.jira,glab-cli,rclone}`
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

A sandbox holds no service key. Every https request it makes goes to a gateway on
the host, and that gateway adds the key for the host on the way out. What the
sandbox holds instead is its own agent credential: one vault, one gateway, and
revocable from the dashboard.

### One gateway, in front of everything

`compose/onecli` runs the gateway, its API, its dashboard and a database, pinned
by `ONECLI_VERSION`. `mise run onecli:up` starts them and waits for health.
Nothing stops them but the operator or a reboot, and no session owns them, so a
second repo and a second container join without registering anywhere.

The gateway publishes port 10255. A container reaches it at
`host.containers.internal:10255`; the dashboard and API sit on 10254 and 10256,
which the host reads as loopback and a container reads by the same name.

An agent is one row in the gateway's database, minted from the managing key that
`onecli login` saves. The connect script turns that agent's credential into
`~/.config/onecli/agent.env` plus two certificates, and the extension reads that
file at container creation.

### What the sandbox gets

The gateway is container environment, set once at `podman create`, derived from
that file:

| Variable | Value |
| --- | --- |
| `HTTPS_PROXY`, `HTTP_PROXY`, and their lowercase twins | the gateway URL carrying this agent's credential |
| `SSL_CERT_FILE`, `CURL_CA_BUNDLE`, `REQUESTS_CA_BUNDLE`, `GIT_SSL_CAINFO`, `PGSSLROOTCERT` | the gateway CA bundle, mounted read-only |
| `NODE_EXTRA_CA_CERTS` | the gateway's own CA, because node ignores `SSL_CERT_FILE` |
| `ONECLI_API_HOST` | the API by the name a container resolves |
| `GH_TOKEN`, `GITLAB_TOKEN`, `JIRA_API_TOKEN`, `ARGOCD_AUTH_TOKEN` | `injected-by-proxy` |

`gh` and its neighbours refuse to run without a token in their environment, and
the gateway replaces whatever they send, so those values are flags. git needs
nothing at all: the header is added before the first request, so git is never
challenged and no credential helper runs.

The certificates are resolved on the host and mounted at their shape under
`/home/dev`.

Three consequences follow from intercepting everything:

- The gateway sees plaintext headers for every host the sandbox talks to, not
  only GitHub.
- With the gateway down, no sandbox has https at all.
- A client that honours none of those variables fails closed rather than
  connecting directly, which is the right direction but looks like an outage.

The environment is set at creation, so a minted agent or a rotated certificate
needs the container recreated. Nothing is emitted unless both certificates mount,
and a container that predates the mounts is left without the gateway and told why.

### Injection is per item, not per scheme in this repo

The policy that used to live here, one rule per host and scheme, is gone. What
authenticates a request is a vault item. A connected app covers GitHub, GitLab,
Jira, AWS, AWS Role and Docker Hub, and the gateway already knows the scheme. An
API key item covers anything else: one host, and the operator picks Bearer, a
custom header, a URL parameter or a URL path.

Two limits shaped that:

- A generic API-key item cannot send HTTP Basic, so `git push` over HTTPS needs
  the GitHub connected app rather than a pasted token.
- A registry returns a scoped bearer after the token exchange, and the gateway
  cannot rewrite a response body, so that bearer does reach the sandbox. It is
  short-lived and scoped to one repository.

A host with no item is forwarded anonymously. Rules narrow what items allow: they
match host, path and method, and can block, ask for a person's approval, or
rate-limit each agent. Method and path rules come through `/v2/org/rules`, because
the dashboard dialog cannot draw them.

### What a sandbox can do to the operator's GitHub account

This is the part to read before trusting the setup. A sandbox can do anything the
operator's token can do on `github.com` and `api.github.com`: read and write
repositories, change settings, add deploy keys. It cannot do it without the proxy,
and the proxy does it for any command in any sandbox on this machine, which is the
point of the design and also the extent of it.

Two things bound that, and neither is a scope.

- No key leaves the gateway. The sandbox holds its own agent credential, which
  works only against this gateway and only for the items in its vault.
- `mise run onecli:down` ends every sandbox's access at once, and the dashboard
  revokes one agent without touching the others.

A vault holding only the items agents need is the scope, and it is the operator's
to set. Until then the statement above is the accurate one.

### The real keys

They live in the gateway's Postgres, encrypted with `SECRET_ENCRYPTION_KEY` from
`compose/onecli/.env`. Only the gateway decrypts them, at request time. Rotating
one is an edit on the item's page: agents use the new value on their next request.

### Long lived, but not managed

The stack restarts with the machine's container runtime only if you tell it to.
It does not survive a reboot on its own. Bring it back with `mise run onecli:up`
and check it with `mise run onecli:status`.

### With the gateway down

No sandbox has https at all, not only remote git and gh. The gateway sits in front
of every client, so a closed port is a closed network. There is no fallback, and
nothing on the host is consulted at any point.

### What this does not cover

SSH remotes. A remote of the form `git@github.com:owner/repo` uses ssh, which the
gateway refuses as a non-HTTP protocol, and the container holds no key. HTTPS
remotes only.

`kubectl` against a cluster that authenticates with client certificates. A
kubeconfig carries key material, so it stays an opt-in read-only mount rather
than something the gateway can supply.

## Tasks

The `onecli:*` tasks are scripts under `mise/tasks/onecli/`, which mise registers
by directory. The sandbox tasks stay inline in `mise.toml`.

Build the image once before the first session, otherwise bash refuses because
`--pull never` finds nothing.

- `mise run sandbox:build` builds the image named in `config.json`
- `mise run sandbox:stats` shows memory, cpu and pids per sandbox container
- `mise run sandbox:prune` removes exited containers and dangling sandbox volumes
- `mise run onecli:env` writes the stack's `.env` with fresh secrets, once
- `mise run onecli:up` starts the stack and waits for health
- `mise run onecli:down` stops it, which leaves every sandbox without https
- `mise run onecli:status` reports each service and whether its port answers
