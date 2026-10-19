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
2. Run the project's checks.
3. Assemble the evidence into before and after pairs.
4. Commit, signed, rebase onto the latest default branch, and rerun the checks.
5. Push the branch.
6. Open the pull request with the evidence in the body, and run the title and body through `deslop`.
7. Run the review loop until clean.
8. Present the pull request URL.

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

**Writing budget.** Hard limits, not targets. `prose-lint` checks markdown for them; run it on anything you changed before finishing.

- Sentences: 6-10 words in chat and commit messages, 12-18 in docs. Nothing over 30 words unless it carries one thought that cannot be split.
- Paragraphs: 1-4 sentences. A list item stays under 3.
- Punctuation: no em dashes, no semicolons. Use a period, comma or colon.
- Comments: explain the why, never restate the code or narrate the change. One line beats three; delete anything a reader can infer from the code.
- Say it once. No summary that restates the piece, no "in this document we will".