# Configure mode: force-trigger Python skills in a project

This workflow writes two independent things to a project's agent-config file (CLAUDE.md, AGENTS.md, or equivalent), and only when the user runs `/python-how-to configure`:

1. An **always-load directive** for `python-how-to` itself, a single unconditional sentence, needing no user confirmation.
2. An optional `## Required Python skills` block that force-triggers a confirmed set of secondary skills.

## When to use

- A new Python project should get the always-load directive once the user asks for it.
- The project has a hard requirement on specific skills, for example `python-security` must apply on every task rather than only when the user says "security".
- A team has agreed on a fixed set of Python standards to enforce on every AI interaction.

## Always-load directive

One line tells the agent to load `python-how-to` before starting Python work, so it in turn routes to whichever other skills the task needs. Unlike the `## Required Python skills` block, this needs no confirmation: it costs one skill description, and it is never wrong, because `python-how-to` only routes. It imposes no project-specific choices.

### Template

```markdown
Before any Python coding, review, debugging, troubleshooting, or setup task, load the `python-how-to` skill first. It routes to whichever other Python skills the task needs.
```

### When it gets written

- **On demand.** `/python-how-to configure` writes it when missing, in addition to any `## Required Python skills` block confirmed below.
- **Nothing writes it unprompted.** No vendored Python skill instructs an agent to edit a project's agent-config file, so configure mode is the only route. Do not add one to a project the user has not asked about.

### Insertion point

- If a `## Required Python skills` block exists, or is being created in the same pass, insert the directive as its own line directly above that heading, separated by a blank line.
- Otherwise append it under a `## Python development` heading, creating that heading if the file has none.

### Idempotency

Grep for the exact sentence before writing:

```bash
grep -n 'load the `python-how-to` skill first' CLAUDE.md
```

Skip the write when it is already present.

## Step 1: Detect the project config file(s)

Each harness reads its own agent-config file or directory. None is more primary than another, so detect which exist and write to all of them when more than one does:

| File or directory | Harness(es) | Format |
| --- | --- | --- |
| `CLAUDE.md` | Claude Code | Markdown, single file, appended to |
| `AGENTS.md` | Codex, OpenCode, and other multi-agent harnesses | Markdown, single file, appended to |
| `GEMINI.md` | Gemini CLI, Antigravity | Markdown, single file, appended to |
| `.cursor/rules/*.mdc` | Cursor | A directory of `.mdc` files, each with its own frontmatter, not one file to append to |
| `.github/copilot-instructions.md` | GitHub Copilot | Markdown, single file, appended to |

If none exist, ask the user which to create.

## Step 2: Idempotency check

For the markdown targets, grep each one for the directive and for an existing block:

```bash
grep -n 'load the `python-how-to` skill first' CLAUDE.md
grep -n "## Required Python skills" CLAUDE.md
```

For Cursor, check whether `.cursor/rules/python-skills.mdc` exists. That file's presence is the idempotency signal, since it is a dedicated file rather than a section inside a larger document.

Write the always-load directive when missing, regardless of what Step 3 decides. If a `## Required Python skills` block already exists, read it and confirm with the user whether to replace the list in place or leave it.

## Step 3: Confirm the skill set with the user

Confirm the set in one round, not a running back-and-forth. Present the recommended set as the default selection, and state the token cost: each always-loaded skill adds its description to every session, so six skills cost roughly 600 tokens at startup.

Recommended set for most Python projects:

```
python-code-quality
python-dependencies
python-error-handling
python-project-layout
python-security
python-testing
```

Add from the codebase context when the project has it:

- FastAPI, Flask, or Django imports, or `manage.py` → the matching framework skill
- `sqlalchemy`, `sqlmodel`, or Django models → `python-database`
- `.github/workflows/`, or a `justfile`/`Makefile` with lint targets → `python-ci`
- A `Dockerfile` or a deploy directory → `python-deployment`
- Queue or worker code (celery, dramatiq, arq, rq) → `python-async`
- An `openai`, `anthropic`, or similar client import → `python-llm-features`
- An `mcp` import, or a `server.py` with FastMCP tools → `python-mcp-servers`
- Stripe, auth rate limiting, or a web frontend served from the app → `python-web-apps`

## Step 4: Write the block

### Markdown targets

Template:

```markdown
Before any Python coding, review, debugging, troubleshooting, or setup task, load the `python-how-to` skill first. It routes to whichever other Python skills the task needs.

## Required Python skills

The following Python skills MUST always be applied when working on this project. Load them at the start of every Python-related task, regardless of whether the user explicitly mentions them.

- `python-code-quality`
- `python-error-handling`
- `python-security`
- `python-testing`
```

Replace the list with the confirmed set. If Step 2 found the directive already present, do not duplicate it. Write only the block.

Insertion point:

- Empty file: write the block at the top.
- Existing content: append after the last section, separated by a blank line.
- Existing `## Required Python skills` block: replace only the bullet list, preserving the surrounding content.

Edit the file directly rather than shelling out to a script, so the change reads as a normal diff. Re-read the file afterwards and confirm the block appears exactly once.

### Cursor target

`.cursor/rules` is a directory, so the append-and-replace logic above does not apply. Create `.cursor/rules/python-skills.mdc` with frontmatter carrying `alwaysApply: true`, then the directive and the confirmed `## Required Python skills` list as its body. That matches the unconditional behaviour of the markdown targets. If the file exists, replace only the bullet list.

## Step 5: Confirm to the user

After writing, summarise:

- Which files or rules were updated
- Whether the always-load directive was added or already present
- Which skills went into the always-load list
- Approximate startup token cost, at roughly 100 tokens per skill description

## Local overrides

The vendored copies in this hub are editable. When a project needs a rule that differs from upstream, change the copy under `config/agent/skills/` and note the divergence in its `metadata` block, rather than listing two competing skills. A refresh against the recorded upstream ref will overwrite an unrecorded edit.
