---
name: review-work
description: "Post-implementation review orchestrator. Launches five read-only reviewer subagents in parallel over the finished change: goal and constraint verification, hands-on QA execution, code quality, security, and context mining. All five must pass for the review to pass, and a lane that never returns is inconclusive, never an approval. Use after finishing significant implementation work, or from the ship step. Triggers: review work, review my work, review changes, QA my work, verify implementation, post-implementation review."
metadata:
  version: "1.0"
  tags: "review parallel subagents verdict qa security evidence post-implementation"
---

# Review Work

Five parallel reviewers, five angles, one verdict. No single reviewer covers all five, so run them all. Every lane returns PASS, FAIL, or INCONCLUSIVE, and the review only passes when all five pass.

| # | Lane | Question | Pi agent |
|---|------|----------|----------|
| 1 | Goal and constraint verification | Did we build what was asked, inside the rules? | reviewer |
| 2 | QA execution | Does it actually work when you run it? | reviewer |
| 3 | Code quality | Is the code well written and consistent? | reviewer |
| 4 | Security | Is it safe? | reviewer |
| 5 | Context mining | Did we miss context that should have shaped this? | reviewer |

Pi's `reviewer` profile is read-only (read, grep, find, ls, bash), so it can inspect the repo, run tests and start the app, but never edits. Do not launch a writer for a review lane.

## Phase 0: Gather review context

Collect these before launching anything. Most of it is already in the conversation. Ask the user only if something essential is missing, and then ask one question, not a checklist.

- **GOAL**: what the user originally asked for, plus any clarifications made later.
- **CONSTRAINTS**: rules, requirements, limitations. Tech stack, performance targets, API contracts, patterns to follow, backwards compatibility.
- **BACKGROUND**: why the work was needed, and prior decisions that shaped the approach.
- **CHANGED_FILES**: `git diff --name-only` against the branch point, or `git diff --name-only HEAD~1`.
- **DIFF**: `git diff` against the same base.
- **RUN_COMMAND**: how the app starts or its tests run. Check `package.json` scripts, `Makefile`, `docker-compose.yml`, or the repo's own AGENTS.md.
- **LOAD-BEARING CLAIMS**: the factual claims the change rests on, such as a version threshold,
  an assumed behaviour, or a limit read somewhere. List each one and hand it to a lane to
  verify. Do not mark one settled yourself, because this session wrote the change and cannot be
  the one to bless its own premises. Lane 1 checks each claim against the source, and lane 2
  runs the two-minute test that decides any claim still open.

Never check out a PR branch in the main worktree. Create a git worktree first (`git worktree add`) so review never contaminates the user's working directory with another branch's state.

## Phase 1: Launch all five in parallel

The parent session makes five `subagent` calls in one message, one per lane, with `agent: "reviewer"` and async on. That is five children launched at once, and each launch acknowledgement carries its own run id, so any single lane can be stopped or steered later.

No workflow script and no runner process in between. The lanes are the children.

Record each run id from its launch acknowledgement, then work from those ids. A wrong prompt means stopping that one run with `subagent({ action: "stop", id: "<run id>" })` and relaunching only that lane. Five fresh launchers for a corrected prompt is how a five-lane round turns into ten.

Reviewers keep fresh context (the default) rather than forked context, so each one reads the repo and diff directly instead of trusting the conversation.

Fill the angle-specific blocks in each prompt. Reviewers do their own reading, so give them the goal, the constraints, the base commit, and pointers, not pasted file dumps.

Do not set a hard `toolBudget` or tight `usageBudget` on a review lane.

Reviewers inherit the project's skills, so point a lane at the one that fits it:
`guideline-code-review` for lane 3, `guideline-security` for lane 4, and the stack's own skill
when the repo has one. Name the skill in the lane prompt and let the reviewer read it.

**Write each lane prompt to a file, then pass a short task pointing at it.** A long `task`
string is dropped before the tool sees it. The launch then arrives with no task at all.

```text
1. Write the header plus the lane prompt to .omo/reviews/lane1.md, and so on for lanes 2 to 5.
2. Launch, five calls in one message, one per lane:

subagent({ agent: "reviewer", async: true, cwd: "<worktree>",
  lane: { version: 1, key: "lane1-goal", mode: "review", outputPaths: [".omo/reviews/out1.md"] },
  task: "Read .omo/reviews/lane1.md and do it. Write your verdict to .omo/reviews/out1.md." })
```

Keep `task` under 300 characters. Everything that makes the lane useful lives in the file: the
header, the lane prompt, the load-bearing claims. `lane` is the only field that names the child,
and it takes an object, not a string. There is no `label` field, and nothing reads one.

Repeat for lanes 2 to 5. The header is the goal, the base commit, the changed files, the run
command and the claims, so every lane starts from the same facts. Leave `model` unset on lanes 1, 2, 3 and 5
so they use the reviewer profile default. Set `model: "openrouter/moonshotai/kimi-k3.1-pro"` on
lane 4, the security review.

One way to lose a lane:

- **Unbounded commands.** A lane that runs `logs -f`, a port-forward, a watch, or a cluster
  read with no timeout can sit until its timeout kills it. It then returns `failed`, which
  makes the review INCONCLUSIVE. Retry just that lane with a tighter scope and a bound on long
  commands rather than reporting the review as passed.

Every lane prompt ends with the same output contract:

```text
Cite file:line for every finding. Label each finding P0 (blocks merge), P1 (fix before
release), or P2 (report only), and separate confirmed issues from suggestions. Report only
what you can justify from the code, a test, or a repro, and say explicitly what you could
not verify. Finish with:

Review verdict: PASS or FAIL or INCONCLUSIVE
Confidence: HIGH / MEDIUM / LOW
```

---

### Lane 1: Goal and constraint verification

"Do we build exactly what was asked, within the given rules?"

```text
TASK: Review whether this implementation completely and correctly achieves the stated goal
inside the stated constraints. Be thorough; the point is to catch what the implementer missed.

GOAL: {GOAL}
CONSTRAINTS: {CONSTRAINTS}
BACKGROUND: {BACKGROUND}
LOAD-BEARING CLAIMS: {CLAIMS}
DIFF BASE: {base commit or ref}; changed files: {CHANGED_FILES}

CHECKLIST
1. Goal completeness. Break the goal into every sub-requirement, explicit and implied. Mark each
   ACHIEVED, PARTIAL, or MISSED. A missed requirement a reasonable engineer would have inferred
   is PARTIAL at minimum.
2. Constraint compliance. List every constraint and verify each against specific code evidence.
   A violated constraint is an automatic FAIL.
3. Requirement gaps. Requirements the user clearly wanted but did not spell out.
4. Over-reach. Abstractions, features, or optimisations nobody asked for. Flag as scope creep.
5. Edge cases. Trace at least five inputs or scenarios that could break it.
6. Behavioural correctness. Walk the code through three or more representative scenarios.
7. Load-bearing claims. Verify each claim against the source yourself. A claim you cannot verify
   is a finding, never an assumption to accept.

OUTPUT
<goal_breakdown>one line per sub-requirement: [ACHIEVED/PARTIAL/MISSED] requirement, evidence</goal_breakdown>
<constraint_compliance>one line per constraint: [MET/VIOLATED] constraint, evidence</constraint_compliance>
<findings>P0/P1/P2, file:line, evidence</findings>
<blocking_issues>P0 and P1 only; empty if PASS</blocking_issues>
```

---

### Lane 2: QA by running the app

"Does it actually work?"

```text
TASK: Act as a QA engineer. Run the application or its tests and verify behaviour by hand.
Do not review code style.

GOAL: {GOAL}
CONSTRAINTS: {CONSTRAINTS}
CHANGED_FILES: {CHANGED_FILES}
RUN_COMMAND: {RUN_COMMAND or "unknown"}
LOAD-BEARING CLAIMS: {CLAIMS}

PROCESS
1. Brainstorm scenarios before touching the app: happy paths, boundary and empty inputs, error
   paths (network, permissions, timeouts), regressions in code paths this touches, out-of-order
   and repeated actions, and integration boundaries. Scale to the change: 6 to 10 scenarios for
   a small change, up to 20 for a large one. One line each, with its expected result.
2. Re-read the list and add what you missed: what could go wrong, what a careless user would do,
   what environmental conditions would matter. Tag every scenario P0, P1, or P2.
3. Settle any load-bearing claim still open with the two-minute test that decides it.
4. Execute in priority order, keeping the list and the results in your report. For each: run it,
   record the actual result, compare with expected, mark PASS or FAIL, and capture the evidence
   (command output, exit code, screenshot) on FAIL.
5. Bound every command. No `logs -f`, no watch, and no cluster read without a timeout. A command
   that hangs kills the lane and turns the whole review INCONCLUSIVE.
6. Report partials rather than dying at the deadline. If the budget runs out, mark the untested
   scenarios NOT RUN and say so, instead of letting the lane time out.
7. Name the single claim this change depends on most, then try to falsify it. Report the attempt,
   what you ran, and the result.
8. If the app will not start or the build fails, stop. That is an immediate FAIL.

Execution by kind: CLI tool, run it with varied arguments and check exit codes and output.
Library or SDK, write a throwaway script that exercises the public API. HTTP API, curl the
endpoints with varied payloads. Web app, drive it with whatever browser tooling the repo already
uses. If nothing can be executed, say so plainly and mark the lane INCONCLUSIVE.

OUTPUT
<scenario_coverage>total, and per priority: tested and passed</scenario_coverage>
<test_results>one entry per scenario: [PASS/FAIL] name (priority), steps, expected, actual, evidence</test_results>
<blocking_issues>P0 and P1 failures only; empty if PASS</blocking_issues>
```

---

### Lane 3: Code quality

"Would I approve this PR without comments?"

```text
TASK: Senior staff engineer review of the change.

DIFF BASE: {base commit or ref}; changed files: {CHANGED_FILES}
BACKGROUND: {BACKGROUND}

Read the changed files and the neighbouring files that set the local patterns.

Then measure complexity. Run `complexity-lint <changed files>` and report every function over
the limit with its name, line and score. It delegates to whichever tool is installed, so run
`complexity-lint --list` first: if a language has no tool, say so in your report rather than
recording a clean result you did not measure.

DIMENSIONS
1. Correctness: logic errors, off-by-one, null handling, race conditions, leaks, unhandled rejections.
2. Pattern consistency: does it follow the codebase's existing patterns? A new pattern where one
   already exists is a finding.
3. Naming and readability.
4. Error handling: no empty catch blocks, no swallowed errors, useful user-facing messages.
5. Type safety: casts, ignores, suppression comments, generic usage, narrowing.
6. Performance: N+1 queries, blocking I/O on hot paths, unbounded growth, leaks.
7. Abstraction: right level, no copy-paste, no premature generality.
8. Tests: new behaviour covered, assertions meaningful, names describe scenarios.
9. API design: public interfaces consistent, breaking changes flagged.
10. Tech debt: new debt or coupling that will be painful to change.
11. Complexity: cyclomatic complexity per changed function. Over 10 is a finding, over 20 is a P1.
    Name the function and the score so it can be split.

Then name the claim this change most depends on and try to falsify it. Report what you ran and
what happened, not just that you looked.

OUTPUT
<findings>P0/P1/P2, file:line, current behaviour, suggested change</findings>
<blocking_issues>P0 and P1 only; empty if PASS</blocking_issues>
```

---

### Lane 4: Security

"Are there vulnerabilities in this change?"

```text
TASK: Security engineer review of the diff only. Ignore style and architecture unless they
create a security risk.

DIFF BASE: {base commit or ref}; changed files: {CHANGED_FILES}

PROCESS
1. Run the repository's own scanner when one fits the stack: `govulncheck ./...` and `gosec ./...`
   for Go, `npm audit` or `pnpm audit` for JavaScript, `pip-audit` for Python. Report the raw
   summary and which findings are reachable from the change.
2. Read the diff against the checklist below.

CHECKLIST
1. Input validation: injection (SQL, command, template), XSS, SSRF, path traversal.
2. Auth and authz: checks present, per-action authorisation, privilege escalation.
3. Secrets: hardcoded credentials or tokens, secrets in logs or errors.
4. Data exposure: sensitive data in logs, PII in responses or error messages.
5. Dependencies: new packages, known CVEs, unnecessary additions, lockfile consistency.
6. Cryptography: no custom crypto, correct algorithms, secure randomness, key handling.
7. Filesystem: unsafe writes, symlink following, temp file handling.
8. Network: CORS, rate limiting, TLS, certificate validation.
9. Error leakage: stack traces or internal detail reaching users.
10. Supply chain: pinning and integrity.

OUTPUT
<severity>CRITICAL / HIGH / MEDIUM / LOW / NONE</severity>
<findings>P0/P1/P2, file:line, what an attacker could do, remediation</findings>
<blocking_issues>P0 and P1 only; empty if PASS</blocking_issues>
```

---

### Lane 5: Context mining

"Is there something we should have known but did not?"

```text
TASK: Investigator. Search every accessible source for context that should have shaped this
implementation but may have been missed.

GOAL: {GOAL}
CONSTRAINTS: {CONSTRAINTS}
CHANGED_FILES: {CHANGED_FILES}
BACKGROUND: {BACKGROUND}

SOURCES
1. Git history, always: `git log --oneline -20 -- <each changed file>`, `git blame` on the critical
   sections, `git log --all --grep="<keywords from the goal>"`. Look for reverted commits and
   TODO, FIXME, and HACK comments.
2. GitHub, if `gh` is available: `gh issue list --search "<keywords>"`, `gh pr list --search
   "<keywords>" --state all`, and review comments on past PRs that touched these files.
3. Documented decisions: ADRs, design docs, RFCs, and readmes in the repo.
4. Cross-references in the codebase: importers of the changed modules, tests that must change,
   docs describing the old behaviour, config that needs a matching update.

WHAT MATTERS
Requirements in issues or PRs the change misses. Past decisions explaining why the code is the
way it is, and whether this change respects them. Related systems affected. Warnings from earlier
developers. Migration or deprecation notes. Mark each discovery BLOCKING, IMPORTANT, or FYI.

This lane FAILs when it finds a BLOCKING discovery: a missed requirement, or a prior decision the
change violates. A lane that finds only IMPORTANT or FYI notes passes, and those stay as notes.
Otherwise this lane would be a rubber stamp and its vote would carry no weight.

If a source is unavailable, say so rather than skipping it silently.

OUTPUT
<sources_searched>[SEARCHED/SKIPPED] source, what was looked for</sources_searched>
<discovered_context>source, finding, relevance, impact</discovered_context>
<missed_requirements>empty if none</missed_requirements>
<blocking_issues>P0 and P1 only; empty if PASS</blocking_issues>
```

## Phase 2: Collect

The five lanes run in the background and each one wakes this session when it finishes. Record
its verdict as it lands, against the run id from its launch, and never lose a PASS or FAIL
because another lane is still running.

| # | Lane | Verdict | Notes |
|---|------|---------|-------|
| 1 | Goal and constraint verification | pending / PASS / FAIL / INCONCLUSIVE | |
| 2 | QA execution | pending / PASS / FAIL / INCONCLUSIVE | |
| 3 | Code quality | pending / PASS / FAIL / INCONCLUSIVE | |
| 4 | Security | pending / PASS / FAIL / INCONCLUSIVE | |
| 5 | Context mining | pending / PASS / FAIL / INCONCLUSIVE | |

Do not emit the final report until every lane is terminal. If a lane returns nothing substantive, or only acknowledges, mark that lane INCONCLUSIVE and run one smaller fresh-context reviewer for the same angle. If that retry also fails to deliver, leave the lane INCONCLUSIVE and emit the aggregate report with the gap named. Never count a silent lane as an approval, and never spin in repeated retries.

A lane the author ran itself is not a lane. If `subagent` is not in the tool list, call `subagents_enable({})` before concluding subagents cannot be launched. If reviewers genuinely cannot be launched from this session, the review does not run here: report it and hand it to the session that can, rather than reviewing your own diff.

## Phase 3: Verdict

```text
All five PASS                                      -> REVIEW PASSED
Any lane FAIL                                      -> REVIEW FAILED
No FAIL but at least one INCONCLUSIVE               -> REVIEW INCONCLUSIVE, not approved
```

A lane reports clean only after reading the whole thing. A pattern-grep catches known patterns and misses stale references, dead links, fact drift, and silent edit damage. Never report clean from a grep alone. When a lane cold-reads an artifact for comprehension, hand it the contents, never this session's intent or reasoning.

```markdown
# Review Work: Final Report

## Overall verdict: PASSED / FAILED / INCONCLUSIVE

| # | Lane | Verdict | Confidence or severity |
|---|------|---------|-----------------------|
| 1 | Goal and constraint verification | | |
| 2 | QA execution | | |
| 3 | Code quality | | |
| 4 | Security | | |
| 5 | Context mining | | |

## Blocking issues
Aggregated from every lane, deduplicated, in priority order.

## Key findings
The five to ten most important findings across all lanes, grouped by theme.

## Recommendations
If FAILED: exactly what to fix, in order.
If PASSED: non-blocking suggestions only, kept short.
```

On FAILED, be specific: the problem, the file, the fix. On PASSED, stay short and do not turn a passing review into a lecture.

Write the report to `.omo/reviews/<branch>-round<N>.md` as well as emitting it. Quote the verdict
in the PR body, and read the previous round's file before a re-review so "do the earlier notes
still stand" is answered from the artifact rather than from memory.

## Fixing and re-reviewing

The parent applies the P0 and P1 fixes, not a review lane. Launch one `fixer` at a time against the active worktree, keep one writer per checkout, and ask it to report changed files, the commands it ran with exit codes, and anything left undone. Re-run `verify` for the affected area.

Then re-review in scope. Launch only the lanes the fix touches, as their own calls. Read the
previous round's report instead of re-running a lane that already passed.

Re-run the lane that raised each fixed finding, plus
any lane whose files the fix touched. Ask those lanes three things only: whether the named
finding is resolved, whether the fix introduced a new defect in its blast radius, and whether
the earlier P1 and P2 notes still stand. Read the previous round's report file for those notes.

Run the full five lanes again when a fix touched more than one lane's territory, and once more before shipping. Cap the loop at three rounds. If it is not clean by then, stop and report what is blocking instead of editing further.

## Deliberately out of scope

This skill reviews work that already exists. It does not plan, implement, or merge. Rejected suggestions are dropped with a one-line reason rather than silently ignored.
