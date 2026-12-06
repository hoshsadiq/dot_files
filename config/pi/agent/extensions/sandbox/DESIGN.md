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

`onecli.vault` in `config.json` names the vault every sandbox registers against.
It comes from the shipped config only: a trusted repo cannot point a sandbox at
another vault, and a test holds that.
Every container is created with:

- `--memory 1g --memory-swap 1g --cpus 1 --pids-limit 512`
- `--cap-drop ALL --security-opt no-new-privileges`
- the host scratch directory bind-mounted at `/tmp`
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
  `~/.terraform.d`, `~/.config/onecli/agent.env` (the credential of the agent
  this machine runs as, which a sandbox never borrows), `~/.config/onecli/stack.env` and
  `~/.config/onecli/backups` (the key that decrypts the vault, and the copies of
  it beside a database dump), `~/.onecli` (the managing key), and the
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
stopped, registers its agent, then installs tools. It runs once per session, and
a second agent in the same repo reuses the running container and its agent.
Creation, registration and `mise install` share a host-side lock file keyed by
repo path, so two sessions starting together cannot race on a container name,
mint two agents, or write one volume at once. macOS ships no `flock(1)`, so the
lock is an exclusive create holding a pid.

A bash call never restarts a container. A stopped container produces an error
that says nothing ran on the host.

A cancelled or timed-out command gets TERM on its process group, a half second
of grace, then KILL, and the call settles only after that.

The command runs as a child of the wrapper, so its own exit code survives. A
signal death reaches the tool as 128 + signal. A command that exits 125 is passed
through too, because the container state is inspected before 125 is read as a
dead sandbox.

An existing container is reused as it is, so a changed limit or mount needs the
container replaced. `podman rm -f <container>`, then a new session. Prune removes
containers that have already exited, which a sandbox left alone has not.

`mise run sandbox:prune` removes exited sandbox containers and volumes no
container uses, disconnects the agents whose containers are gone, and never the
shared `pi-sbx-cache`. Session shutdown leaves the container alone, so a child
session cannot remove its parent's.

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
`onecli login` saves. Each sandbox mints its own, so no two sandboxes share an
identity and revoking one leaves the others working.

### One agent per sandbox, named after its container

The agent is called `pi-sbx-<dirname>-<hash>`, the same string `podman ps`
shows, so `onecli agents list` reads like the container list and a container can
be traced to its agent by name alone.

`bin/onecli-stack agent-ensure` mints a connect token on the host, then runs the
connect script inside the container with `podman exec`. The script writes
`~/.config/onecli/agent.env` and two certificates into the container's own home,
so no credential file is mounted from the host any more.

Registration is part of `ensureSandbox`. It runs inside the same per-repo lock,
after the container is up and before `mise install`, and a bash call waits on
that promise, so no command can precede it. A failure refuses bash and names the
command that fixes it by hand, because an agent minted late answers 401.

Three details make it work:

- The container is created with `--add-host host.docker.internal:host-gateway`.
  The connect script carries this machine's loopback address and rewrites it to
  that name only when the container can resolve it.
- The script runs with `ONECLI_RUNTIME=docker`. Podman writes
  `/run/.containerenv` rather than `/.dockerenv`, so the script would otherwise
  read the container as a server, keep its api on loopback, and fetch nothing.
- The token reaches the script on standard input, so it is never in a host
  argument list, a log or a file. Inside the container it is one argument to the
  install script for the life of that process, and that container's own user ends
  up holding the credential regardless.

A container that already holds its agent keeps it. `agent-ensure` reuses the
identity whose id matches the file in the container, and two sessions starting
together are serialised by the lock, so one container never ends up with two
agents. A revoked agent is replaced on the next session, because its id no
longer appears in the list.

### Removal

An agent outlives its container. `mise run sandbox:prune` runs
`bin/onecli-stack agent-reconcile` after its removals: every `pi-sbx-*` agent
whose container no longer exists is disconnected, and an agent this machine did
not mint, such as `pi-sandbox`, is left alone. A container removed by hand is
caught by the same pass.

### What the sandbox gets

The gateway is the container's own environment, written by the connect script
and read by the exec wrapper before each command runs:

| Variable | Value |
| --- | --- |
| `HTTPS_PROXY`, `HTTP_PROXY`, and their lowercase twins | the gateway URL carrying this agent's credential |
| `SSL_CERT_FILE`, `CURL_CA_BUNDLE`, `REQUESTS_CA_BUNDLE`, `GIT_SSL_CAINFO`, `PGSSLROOTCERT` | the gateway CA bundle, written in the container |
| `NODE_EXTRA_CA_CERTS` | the gateway's own CA, because node ignores `SSL_CERT_FILE` |
| `ONECLI_API_HOST` | the API by the name a container resolves |
| `GH_TOKEN`, `GITLAB_TOKEN`, `JIRA_API_TOKEN`, `ARGOCD_AUTH_TOKEN` | `injected-by-proxy` |

`gh` and its neighbours refuse to run without a token in their environment, and
the gateway replaces whatever they send, so those values are flags. git needs
nothing at all: the header is added before the first request, so git is never
challenged and no credential helper runs.

The certificates live under `/home/dev/.config/onecli`, written by the connect
script itself. The wrapper adds `host.containers.internal` and
`host.docker.internal` to `NO_PROXY`, which the script does not name and the
stack's own probes need.

Three consequences follow from intercepting everything:

- The gateway sees plaintext headers for every host the sandbox talks to, not
  only GitHub.
- With the gateway down, no sandbox has https at all.
- A client that honours none of those variables fails closed rather than
  connecting directly, which is the right direction but looks like an outage.

A container created before this change carries the operator's own agent proxy in
its creation environment, the `Config.Env` that `podman inspect` shows. That is
the shared identity this change removes, and no wrapper can take it back out, so
such a container refuses bash and names the removal that replaces it.

A reused container keeps the certificates it was given, because registration
returns before the connect script runs once the identity matches. A rotated
gateway certificate therefore needs `podman rm -f` and a new session. Prune is
not that: it removes containers that have exited, and a sandbox that was simply
left alone is still running.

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
`~/.config/onecli/stack.env`, which `compose/onecli/.env` symlinks to. Only the
gateway decrypts them, at request time. Rotating
one is an edit on the item's page: agents use the new value on their next request.

### One seam, so the stack can move

Every local detail of running the stack lives in `bin/onecli-stack`: bringing it
up, probing health, reading its version, reporting status, backing it up. The
`onecli:*` tasks are one-line wrappers around it, and this extension runs it and
reads its answer, so neither knows a compose file, a container name or a podman
command. What must survive the move to a cluster is the contract: probe first,
fail closed naming the command that fixes it, bound the wait, and stay safe when
two sessions start at once. What gets replaced is that one file, and this
extension needs no change.

### Before a container exists

An environment fixed at creation cannot be repaired later, so the credential
chain is settled first, in this order, stopping at the first piece that cannot
be fixed:

1. The podman machine runs. Starting it is bounded, and progress goes to the
   session's status line, because a cold boot looks like a hang.
2. The stack answers. The gateway's own health endpoint is asked first, so a
   healthy machine pays one local request and no container change. The stack is
   started only when that probe fails, behind a lock two sessions share.
3. The container is created, and the agent it will use is registered: minted on
   the host with the managing key, then connected inside the container.
4. The container that was just created can reach the gateway at
   `host.containers.internal:10255`.

A failure at any step refuses bash and names the piece and the command that
fixes it by hand. Nothing here stops a container.

A machine that has never run `onecli login` cannot mint, so its sandboxes refuse
bash until it does. That is the trade: no sandbox runs on an identity the
operator cannot revoke.

### Reaching this machine is not egress

`NO_PROXY` always carries `localhost`, `127.0.0.1` and `host.containers.internal`,
whatever the agent file says, and the extension adds them itself. The gateway
refuses private destinations, so a sandbox call to the OneCLI api on 10256 that
went through the proxy came back as a refusal that looks like an outage. That
refusal is the default: `GATEWAY_ALLOW_PRIVATE_DESTINATIONS` in the compose file
can open addresses on purpose, so the exemption belongs in the container's
environment rather than in an assumption about the gateway.

What a sandbox may reach on the internet is one list,
`config/onecli/egress-hosts.txt`. Today it is a reachability check:
`mise run onecli:status` fetches every host on it from inside a sandbox, through
the gateway, so a host that stopped answering fails a check instead of a build.
Those probes run curl with the container's own `agent.env` sourced, because the
proxy they are testing lives there and not in the container as it was created.
The gateway is not an allowlist by its own documentation: a host with no vault
item is forwarded anonymously. Refusing unlisted hosts needs an allowlisting
proxy in front of the gateway, and that list is its input.

### A fresh boot

A LaunchAgent runs `onecli-stack up` at login, with `RunAtLoad` and no
`KeepAlive`. Login launch beats a line in the shell profile because the stack has
to be healthy for a session that starts in any terminal, and because a profile
hook makes every new shell wait on it.

It is `up` rather than `ensure` because the job's whole job is the stack: `ensure`
also probes a container when one is named, and says nothing the login needs. No
agent is involved either way, since `ensure` no longer reads any agent file.

No `KeepAlive`, so the job does not re-start the stack behind a deliberate
`mise run onecli:down`. A session's preflight does start it again, and that is
the intended net below this one.

Install it from the main checkout, so the job points at a path that outlives any
branch:

```bash
mise run onecli:autostart install
```

The log is `~/Library/Logs/onecli-stack.log`, and its errors are in
`onecli-stack.err` beside it.

This extension and the seam are both loaded from the checkout that
`install/pi-setup.sh` links into `~/.pi/agent/extensions`, which is
`~/dot_files`. A branch's copy takes effect only once it reaches that checkout,
so a session on a fresh branch waits for the merge. When the seam is missing
there, the refusal says so and names the pull that fixes it.

### After a reboot, or a podman machine restart

The podman machine is a VM, and restarting it kills every sandbox container on
the machine, not only this repo's, so never do it to fix the stack. When it does
happen, expect this: `podman machine start`, then `mise run onecli:up`, then
`mise run onecli:status`. Every sandbox container has to be recreated with
`podman rm -f <name>` and a new pi session, because its environment and mounts
are fixed at creation. The stack's own data survives: the vault is in
`onecli_pgdata`, and the key sits outside every checkout at
`~/.config/onecli/stack.env`.

### The key has one home, outside every checkout

The secrets file is `~/.config/onecli/stack.env`, mode 0600, and
`compose/onecli/.env` is a symlink to it. A worktree gets removed, and losing the
file with it would orphan every stored credential while the database still holds
them. `ONECLI_STACK_STATE_DIR` and `ONECLI_STACK_ENV_FILE` can move that file, and the
deny list above is written against the default location. A relocated state
directory puts the key somewhere the sandbox would mount it, so leave it where it
is.

`mise run onecli:backup` copies the key and dumps the volume into
`~/.config/onecli/backups/<timestamp>/`, printing sizes and never values.
`mise run onecli:adopt` rebuilds the file from a running stack, which is the way
back when it is gone and the vault is still there. The `env` task refuses to
generate a new key once the vault volume exists.

### Upgrading without losing the vault

`mise run onecli:upgrade <version>` backs up first, moves `ONECLI_VERSION`, brings
the stack up, then checks what it can: the volume is still there, the item count
is compared before and after (a change is a warning, not a failure), and the
gateway must report the new version. A failed start or a wrong version puts the
pin back, and a successful one leaves it. Migrations run forward, so a checkout
left on the old pin may now have a schema newer than its code: restore from the
backup above rather than guessing. This task does not re-vendor
`docker-compose.yml`; diff the new upstream copy against this one when it changes.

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
- `mise run sandbox:prune` removes exited containers and dangling sandbox volumes, and disconnects the agents left behind
- `mise run onecli:env` writes the secrets file once, and never after a vault exists
- `mise run onecli:adopt` rebuilds it from a running stack, for when it is lost
- `mise run onecli:up` starts the stack and returns once the gateway answers
- `mise run onecli:apply` makes the running stack match the pinned version
- `mise run onecli:pin <version>` moves the pin without touching the stack
- `mise run onecli:down` stops it, which leaves every sandbox without https
- `mise run onecli:preflight` runs, by hand, the stack half of the chain a session runs
- `bin/onecli-stack agent-ensure --container <name> [--vault <id>]` registers one sandbox's agent, or reuses the one it holds
- `bin/onecli-stack agent-reconcile` disconnects every `pi-sbx-*` agent whose container is gone
- `mise run onecli:status` reports services, health from the host and from a sandbox, egress, and the GitHub app, and exits non-zero when a check fails
- `mise run onecli:egress` fetches every host in `egress-hosts.txt` from a sandbox
- `mise run onecli:version` shows the pinned version and the one the gateway reports
- `mise run onecli:backup` copies the key and dumps the vault volume
- `mise run onecli:upgrade <version>` backs up, moves the pin, and proves the vault survived
- `mise run onecli:autostart install` installs the login job
