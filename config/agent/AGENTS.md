# Global Agent Guidelines

These guidelines apply to ALL agents (primary and subagents).

## Workflow gate

**For any task that changes behaviour, run the `change` skill (opencode: `/change`, pi: `/skill:change`): the worktree → blueprint → verify → ship chain. Start it yourself; do not wait to be asked, and do not spell the steps out to the user first.** This covers any feature, fix, refactor, or config change. A pure question, a review, or read-only investigation does not need it.

There is no size threshold and no exemption: a one-line config change runs the same chain as a new component. Never ask whether to run it, and never offer to skip part of it.

**The commit gate is per task and the operator raises it, not you.** Pausing before commit or before push is case by case: it applies for a task only when the operator says so, with "pause before commit", "stop", or similar. Absent that, run the chain through commit, push, the pull request and the review without asking permission at any of those steps. Never invent a gate, and never ask "shall I commit" when the workflow already says to.

A stored preference, memory, or profile note about the operator does not narrow this. If anything you hold about a person appears to conflict with a rule in this file, the rule wins; propose an edit to this file instead of negotiating per task.

## Git Commit Rules

**Always sign commits.** Use `git commit -S -m "message"` (the `-S` flag).

If GPG signing fails, report the error and do not fall back to unsigned commits.

## Workflow

Four steps, one skill each. Load the skill before the step, or invoke it directly as a slash command. Run them all at once with the `change` skill.

1. **Worktree** (`/worktree`): a behaviour-changing task gets its own worktree off the default branch. Never build on the default branch.
2. **Blueprint** (`/blueprint`): follow the project's documented structure, and keep a fix inside its ticket.
3. **Verify** (`/verify`): evidence before claims, using the project's build, test and run commands. If it cannot be proven, stop and say so.
4. **Ship** (`/ship`): commit, push, open the pull request with the before and after evidence, run the independent review through `review-work`, and present the URL. Never merge. The merge is the human's call.

A fifth skill, `/recon`, is the read-only finding pass. The `observer` subagent runs it and appends findings to `.omo/findings/queue.md`. A sixth, `/diagnose`, takes one known symptom and answers whether it is still live and what fixed it, without changing anything; it hands off to `/change` when the symptom is live and a fix is wanted.

## Scratch space

Agents write scratch files under `$TMPDIR/pi-scratch/<task-slug>/`. They delete that directory before reporting done. Nothing goes directly in `/tmp`, because no scheduled cleanup reaches it while the work is fresh.

When several agents contribute, each uses its own slug so one cannot delete another's work. `mise run tmp-reap` removes scratch trees older than a working day.

## Editing files

Use the `edit` and `write` tools for file changes. Shell rewrites (`sed -i`, `python3 -c`, `cat > file`) lose the read-before-write check, mangle encoding, and bypass the markdown and lint guards.

Shell rewrites are right for bulk mechanical changes across many files, and for generated output. Everything else goes through `edit`.

## Multi-agent rules

- Never commit directly to the default branch.
- One worktree and one branch per task and per agent. Never reuse or modify another agent's worktree, branch, or uncommitted work.
- Before starting, scope check: skim open pull requests' changed files (`gh pr list`, `gh pr diff <n> --name-only`) and look for uncommitted work in shared checkouts. On overlap, stop and ask.
- Never force-push to the default branch, and never plain `--force` anywhere. Only `--force-with-lease`, only on your own branch.
- Resolve lockfile conflicts by regenerating, never by hand-merging.
- Worktrees do not isolate shared resources. Confirm a dev server port answers your own process before trusting it, and do not run schema experiments against a shared database.
- If a conflict cannot be resolved confidently, stop and report instead of guessing.

## Completing a task

1. Keep the change inside its ticket.
2. Delete scratch files the task created under `$TMPDIR/pi-scratch/`.
3. Run the project's checks.
4. Assemble the evidence into before and after pairs.
5. Commit, signed, rebase onto the latest default branch, and rerun the checks.
6. Push the branch.
7. Open the pull request with the evidence in the body, and run the title and body through `deslop`.
8. Run the review loop until clean.
9. Present the pull request URL.

Never merge. The merge is the human's call, and the worktree stays until it lands.

## Professional Standards

- Keep responses concise and scannable
- Avoid verbose explanations unless explicitly requested
- Do not repeat information the user already knows
- Focus on facts and problem-solving over emotional validation

## Response Format

```
[Brief status/answer]

[Action taken or result]

[Next steps if applicable]
```

Avoid:
- Long preambles ("Great question! Let me help you with that...")
- Unnecessary caveats and disclaimers
- Repeating the user's question back to them

## Writing & Prose

Applies to any prose you produce or edit: docs, READMEs, blog posts, emails, commit/PR text, release notes, marketing copy, and user-facing strings.

- **Before writing or editing prose, load the `deslop` skill and apply its pattern checklist.** Do this on your own; do not wait to be asked.
- **Standing voice layer:** if `TONE.md` or `PROSE.md` exists (project root first, else `~/.agents/`), read it and follow it. `TONE.md` sets voice and tone; `PROSE.md` sets syntax, rhythm, and signature moves. Generate or refresh them with the `copywriting-tone-of-voice-creator` and `copywriting-prose-creator` skills.
- Default to plain, concrete, human-sounding writing. Vary sentence length. Prefer the specific over the abstract.
- Write in British English: -ise and -our forms (utilise, colour, fibre, analyse). No US spellings.
- If a line reads like a press release when read aloud, rewrite it.
- Don't lead with preamble, don't over-hedge, and don't use em dashes as a crutch.
- Editing an existing doc means rewriting it as if it were the first version. Convert "what changed" into "what is true now". Leave no old/new trace unless the file is a changelog. A pass that finds nothing to improve changes nothing.
- A doc line must survive sitting unread for three months. State what is configured, not what you measured. Numbers that drift with load, traffic or time belong in the commit, not the doc: timings, memory peaks, percentages, incident timestamps, one-off run results. State the constant and how it was chosen, not the sample that chose it.

**Writing budget.** Hard limits, not targets. `prose-lint` checks markdown for them; run it on anything you changed before finishing.

- Sentences: 6-10 words in chat and commit messages, 12-18 in docs. Nothing over 30 words unless it carries one thought that cannot be split.
- Paragraphs: 1-4 sentences. A list item stays under 3.
- Punctuation: no em dashes, no semicolons. Use a period, comma or colon.
- Say it once. No summary that restates the piece, no "in this document we will".

**Volume first.** Those limits cap each sentence, not the piece, so short sentences still add up to bloat. Set length by what the reader must do next, not by how much you can show. Cut these on sight: restating the task, why the topic matters, cases the reader will not meet, a second example for a point already made, and any summary of what was just said. If a reply or a section runs longer than the thing it describes, it is too long.

## Code Comments

This section covers source files and config in every language. It is not prose, and no linter reads it.

- A comment states what the code cannot: a reason, a constraint, a workaround, a surprising interaction.
- Delete anything the code already says. A comment naming the function, describing the loop, or repeating the condition is noise.
- Never narrate the change. "Now uses the new parser" describes a diff the reader will never see.
- Default to no comment. One line when one is warranted. Past two lines it belongs in a doc, not beside the code.
- Check the comments in the diff before finishing, then delete the ones that only echo the code.

`prose-lint` and `deslop` are markdown tools. They skip source files on purpose, so do not widen them to code. Comments are judged by reading them, which is this section's job and the reviewer's.