# Pi file access policy

This extension puts a policy in front of pi's file tools. A path inside the
project runs as before. A path outside it is refused until the operator grants
it. The bash boundary is a separate extension and does not cover these tools,
which run in the pi process.

`grep`, `find` and `ls` are covered too, because reading directory listings and
file contents is the same reach. So are `write` and `edit`, including a target
that does not exist yet.

## Where the decision happens

The extension subscribes to `tool_call` and blocks. It reimplements no tool and
never touches file contents itself. A blocked call returns pi's normal tool
error carrying the reason, so the model sees a refusal and the operator sees it
in the transcript.

## The project root

The project root is the git top level of the session cwd, falling back to the
cwd when there is none. A path equal to it or below it needs no decision. The
root is resolved before comparison, because on macOS a cwd of `/var/...` and a
resolved path of `/private/var/...` would otherwise never match, and every file
in the project would prompt.

## What is always refused

The deny list lives in `config.json` and beats every grant. It covers the
credential directories, listed below, and three basename patterns: `id_*`,
`*.pem`, `*.key`. A path is refused when it is a denied path, sits inside one, or
its basename matches a pattern.

- `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/.kube`, `~/.config/gh`
- `~/.config/gcloud`, `~/.config/containers`, `~/.config/sops`, `~/.docker`
- `~/.netrc`, `~/.npmrc`, `~/.pi/agent`, `~/.azure`, `~/.oci`
- `~/.config/rclone`, `~/.cargo/credentials.toml`, `~/.terraform.d`
- `~/.git-credentials`, `~/.pypirc`, `~/.yarnrc.yml`, `~/.bunfig.toml`

`~/.pi/agent` is denied, so the agent cannot use its own file tools to read or
edit the policy files, or to read session transcripts. In a sandboxed session
bash cannot reach that directory either, because the sandbox mounts only the git
and mise configs. Read those files outside pi, in a normal shell.

A search root that holds a denied path is refused too, even when the operator
granted the directory. `grep` with the search root set to `~` reads every file
below it, `~/.ssh` included, so a root over a secret counts as reading the
secret. The refusal names the entry it would reach.

The same applies to denied basenames. `grep` reads every file below its root, so
a `*.key` file anywhere under the root is refused as well, and the refusal names
that file. The walk visits every directory, `.git` and `node_modules` included,
because a search can reach them. It stops at 200000 entries or 1.5 seconds and
refuses the search rather than allowing it unchecked. That walk is the price of
a recursive tool over a deny list.

`bash` and `powershell` are not covered here, and neither are tools from other
sources, such as a filesystem MCP server. Those are separate boundaries.

The basename patterns match anywhere, including inside the project, and without
regard to case, because `SERVER.KEY` is the same secret as `server.key`. A repo
file called `server.key` is refused to `read`, `write` and `edit`, and a
recursive tool over its directory is refused too.

## Resolution before the decision

Every path is resolved with `realpath` first, so a symlink inside the project
that points at `~/.ssh` resolves to the secret and is refused. A grant compares
against the resolved target for the same reason.

`write` and `edit` often name a file that does not exist. The deepest existing
ancestor is resolved and the remaining segments are appended, so a new file
below a symlinked directory resolves through that link.

pi's own tools normalise the string before opening it: unicode spaces become a
plain space, a leading `@` is stripped, `~` is expanded, and a `file://` URL
becomes a path. The policy applies those same four rules first. Judging a
different string than the tool opens is how a path passes as in-project while
the tool reads a secret.

The deny list is then tested against the path as written and against the
resolved path. On this machine `~/.ssh/config` is a symlink into the dotfiles
repo, so the resolved path alone would leave that file readable.

Every comparison that decides access goes through one helper in `paths.ts`. Three
defects in this extension came from a second spelling of the same comparison that
forgot to fold case. The helper asks the volume whether case matters, by flipping
the case of a file that exists and comparing inodes, and folds only when it does.
A unit check reads the sources and fails if any other file compares paths or
folds case, so the next comparison cannot skip it.

`paths.test.ts` sits beside the module and holds the filesystem facts the design
rests on, checked rather than assumed. Run it with
`node --test config/pi/agent/extensions/file-policy/paths.test.ts`. The most
important one: on this volume `realpath` returns the spelling it was given, so
`realpathSync("foo")` and `realpathSync("Foo")` differ as strings while naming
one directory. Canonical paths therefore cannot be compared as text, and the
allow side proves a folded match by inode. If a future macOS returns on-disk
casing instead, that test fails and says so.

The `read` tool has one more habit. When the exact name is missing it falls back
to other spellings: a narrow no-break space before `AM` or `PM`, the NFD form
macOS stores, and curly quotes. The policy picks the same first existing
spelling, so a repository cannot point a fallback name at a file outside the
project.

Those rules cover POSIX paths. Windows forms such as `~\file` are not handled,
and this policy has not been run there.

Only `read`, `write`, `edit`, `grep`, `find` and `ls` are inspected. All six take
the path under `path`. For `grep` and `find` it is a search root, and the refusal
says so. Finding the argument names in the tool definitions rather than assuming
`path` is what keeps this table correct.

## Grants

The prompt offers six outcomes. Four grants last for the session, one is written
to disk, and the last one denies:

| Outcome | Scope |
| --- | --- |
| allow once | this call only |
| allow this file for the session | one resolved path |
| allow this directory for the session | one resolved directory |
| allow this project for the session | the git root of the path in question |
| always allow this directory | `~/.pi/agent/file-policy.json` |
| deny | nothing, and the refusal is logged |

That global file and the repo's policy file share one shape:
`{"allow": ["/a/dir", "~/b/dir"]}`. Entries must be absolute or start with `~`.
The repo file sits beside the project's other pi config, in the directory pi
names in `CONFIG_DIR_NAME`, which is `.pi` unless a build renames it.

A repo policy file loads only when pi trusts the project. Every entry is
resolved and checked against the deny list at load. An entry naming a denied path
is dropped, logged, and reported to the session, so a config that names `~/.ssh`
grants nothing. A grant of `~`, or any directory holding a denied path, is
refused for the same reason.

The policy's own files are never writable through a file tool. That covers the
project policy file and the extension source, so a model cannot grant itself
access or edit the code that judges it. A grant file that cannot be parsed is
reported and left alone rather than replaced, and the new file is written beside
the old one and renamed into place.

A scope holding a denied path is not grantable. One click on any file sitting
directly in `~` would otherwise hand over the whole home, secrets and all. The
prompt refuses that scope, says which entry it would reach, and logs it. A policy
file entry naming such a scope is refused at load for the same reason.

A grant is per path, not per tool. Allowing a directory so the agent can read a
log there also lets it write there.

## Without a prompt

Print and JSON sessions have no UI, so there is nothing to ask. An outside path
is refused, and the reason names both policy files and the interactive
alternative. That reason is the only route from a headless session to a grant.

A denied path never prompts, in either mode. There is nothing to decide.

## Logging

Every refusal appends one JSON line to `~/.pi/agent/file-policy.log`: the time,
the tool, the resolved path, and the reason. A refused policy-file entry is
logged the same way with `"tool": "policy"`. The file is created readable by its
owner only. A log that cannot be written is ignored, because a missing log must
not become a different failure.

A refusal caused by a config that cannot load is reported to the session instead
of logged, because the log path is part of that same config.

## Fail closed

If `config.json` cannot be read or parsed, every file tool call refuses and the
reason names the config file. The deny list is part of what failed, so the safe
state is no file access at all. Session start also reports the error, so the
operator sees it before the first refusal.

## Known limits

- Foreground subagents do not load ambient extensions, so they bypass this policy
  entirely. The fix is a `subagentOnlyExtensions` line naming this extension in
  every agent profile under `config/pi/agent/agents/`. That directory does not
  exist on the branch this landed from, so the wiring is not here.
- A session grant lives in the pi process that made it. A subagent is a separate
  process with its own grants, so neither side widens the other by accident.
- This is a policy inside a process, not an operating system boundary. Anything
  running outside the pi process, bash included, is unaffected.
- A recursive search pays for a directory walk, so a very large tree is refused
  rather than searched. Narrow the root. A grant does not help, because the walk
  runs before any grant is consulted.
- A tool from another source is not inspected. That includes MCP tools, custom
  tools and `bash`.
- Windows path forms are not normalised, so the parity with pi's resolver holds
  on POSIX only.
- Case folding follows the volume. On a case-insensitive volume `~/.SSH` is
  `~/.ssh`. On a case-sensitive one nothing folds, and two paths that differ only
  by case stay distinct.

## Pointing a run at another config

`PI_FILE_POLICY_CONFIG` names a different `config.json`. The evidence suite uses
it so a run writes its own grant file and log into a fixture rather than the
operator's. Only the process environment can set it, which a model cannot reach.

## Activation

`install/pi-setup.sh` symlinks the extension into `~/.pi/agent/extensions/`.
Run `bash install/pi-setup.sh`, then start a new session. The `agents-setup` mise
task does not create this link: it wires the shared agent config and leaves the
pi extension wiring to that script.
