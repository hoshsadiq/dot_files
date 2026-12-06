# Competing clusters: deep disambiguation

Eleven clusters where skills overlap, each with a boundary table and routing examples. A twelfth sets out the settings where `python-web-apps` disagrees with the rest of the set, and gives the precedence order for resolving them. Each cluster includes gap cases the individual skill descriptions do not settle on their own.

---

## 1. Quality cluster

| Skill | Unique territory | Does NOT own |
| --- | --- | --- |
| `python-code-quality` | The edits themselves: ruff rules, formatting, mypy errors, typing patterns, Pythonic rewrites | Scaffolding, whole-repo verdicts, security |
| `python-project-setup` | The files that configure the tools: pyproject.toml sections, uv, pre-commit, the CI job | Whether the code under them is any good |
| `python-library-review` | A structured assessment of a whole library with prioritised findings | Making the fixes |
| `python-testing` | Test suites, fixtures, mocking, coverage | Lint and type configuration |

**Routing examples:**

- "ruff keeps flagging line length, where do I change it?" → `python-project-setup` (the config), with `python-code-quality` for the rules behind it.
- "This module has twelve `except Exception` blocks" → `python-code-quality` (rewrite) plus `python-error-handling` (what the exception hierarchy should be).
- "Is this dependency healthy enough to adopt?" → `python-library-review`.
- "mypy passes locally and fails in CI" → `python-ci` (toolchain pin), then `python-project-setup` (config).

---

## 2. Setup versus layout

| Skill | Unique territory |
| --- | --- |
| `python-project-setup` | Toolchain and files: uv, pyproject.toml, ruff, mypy, pytest, pre-commit, CI |
| `python-project-layout` | Structure: src layout, package boundaries, module ownership, import direction, circular imports |

Both apply to a new project, and they answer different questions: what builds it, and where the code lives.

**Routing examples:**

- "New service, where do I start?" → both, `python-project-setup` first so the toolchain exists.
- "We have a circular import between `services` and `models`" → `python-project-layout`.
- "Where should a repository class live?" → `python-project-layout`.

---

## 3. Security cluster

| Skill | Unique territory | Does NOT own |
| --- | --- | --- |
| `python-security` | Threats: injection, deserialisation, secrets, sensitive logging, and the audit tooling | Login flows, permission models |
| `python-auth` | Authn and authz design: OAuth2, OIDC, JWT, sessions, RBAC, ABAC, service credentials | The wider threat surface |
| `python-dependencies` | Pinning policy, lockfiles, scanning, upgrade cadence | Application code vulnerabilities |

**Routing examples:**

- "Audit this service before launch" → `python-security` as the primary, with `python-auth` if it has a login path.
- "Our JWT validation accepts `alg: none`" → `python-auth`, then `python-security` for the rest of the surface.
- "pip-audit reports a CVE in a pinned transitive dependency" → `python-dependencies` (upgrade or pin), `python-security` (reachability).

---

## 4. Data cluster

| Skill | Unique territory |
| --- | --- |
| `python-database` | Steady state: model standards, relationships with cascade and lazy loading, naming, indexing strategy, Alembic discipline |
| `python-migrations` | The change itself: expand and contract, batched backfills, dangerous operations and their locks, reversibility |

**Routing examples:**

- "Add a `deleted_at` column and filter every read by it" → both, `python-database` for the query shape and `python-migrations` for the zero-downtime path.
- "Reads are slow after the last release" → `python-database` (query and index), with `python-observability` if the evidence is only in production.
- "A backfill locked the orders table for four minutes" → `python-migrations` (batch it).

---

## 5. Performance cluster

| Skill | Unique territory | Does NOT own |
| --- | --- | --- |
| `python-performance` | Profiles and optimisation: benchmark method, pyinstrument, memray, caching | Always-on instrumentation, deciding what to alert on |
| `python-observability` | Production signals: metrics, traces, spans, alert thresholds | One-off local measurement |
| `python-lazy-dependencies` | One specific cause: heavy work reached from a cheap path through a shared constructor, factory, or import | General optimisation |

**Routing examples:**

- "The endpoint p99 doubled last night" → `python-observability` first (find where), then `python-performance`.
- "`count_words()` takes 400ms" → `python-lazy-dependencies` (something heavy is loading), then `python-performance` to confirm with a profile.
- "I need to cut memory in the ingest worker" → `python-performance` (memray).

---

## 6. Logging versus observability

| Skill | Unique territory |
| --- | --- |
| `python-logging` | The logger: structlog configuration, levels, structured fields, request-scoped context, what never to log |
| `python-observability` | OpenTelemetry traces and metrics, span and metric patterns, trace correlation, alert thresholds |

The overlap is correlation: a trace id in a log line belongs to both. Load both when the goal is a usable production signal, and `python-logging` alone when the goal is readable output.

**Routing examples:**

- "Logs are unreadable in the container" → `python-logging`.
- "We cannot tell which service a 500 came from" → both, `python-observability` for the trace, `python-logging` for the correlation field.
- "Passwords show up in exception logs" → `python-logging` plus `python-security`.

---

## 7. Delivery cluster

| Skill | Unique territory |
| --- | --- |
| `python-ci` | The pipeline: stages, the GitHub Actions template, the gate rules, required status checks |
| `python-deployment` | The artifact and rollout: multi-stage Dockerfile, health check endpoint, graceful shutdown, twelve-factor config |
| `python-observability` | What the rollout is judged by once live: metrics, traces, alert thresholds |

`python-deployment` writes the health check endpoint. `python-observability` supplies the metrics and the alert thresholds that read it. `python-ci` asserts the pipeline, not the endpoint.

**Routing examples:**

- "CI is green but the container crashes on start" → `python-deployment`.
- "Add a smoke test that the image boots and answers `/healthz`" → `python-deployment` for the endpoint, `python-ci` for the job that calls it.
- "Release day, schema change included" → `python-migrations` for the steps, `python-deployment` for the order.

---

## 8. Framework versus stack

| Skill | Unique territory |
| --- | --- |
| `python-fastapi`, `python-django`, `python-drf`, `python-flask` | Framework mechanics: layout, routing, models, views, serializers, framework-specific gotchas |
| `python-web-apps` | The cross-cutting reference stack: FastAPI with async SQLAlchemy and Postgres, auth rate limiting, Stripe billing, frontend choice, background jobs, containerised deploy |

**Routing examples:**

- "Add a dependency that reads the current user" → the framework skill.
- "We are starting a new product and want a boring, production-ready stack" → `python-web-apps`, then the framework skill it names.
- The two disagree on stack choices → the project's existing code wins. Follow the framework skill for mechanics, and take only the parts of `python-web-apps` the project has not already settled.

---

## 9. Library shipping cluster

| Skill | Unique territory | Does NOT own |
| --- | --- | --- |
| `python-packaging` | Build and publish: metadata, wheel and sdist, trusted publishing, conda | Version numbers, changelogs |
| `python-release-management` | Semver, changelog, release automation, deprecation workflows, migration notes | The artifact itself |
| `python-dependencies` | What this project depends on, and how those are pinned | Publishing this project |
| `python-api-design` | What the public surface should be, and how it changes over time | The mechanics of shipping it |

**Routing examples:**

- "Publish 2.0 with two breaking changes" → `python-release-management` (version and changelog) plus `python-packaging` (artifact), and `python-api-design` for the deprecation window.
- "Trusted publishing fails on PyPI" → `python-packaging`.
- "Should this be a major or minor bump?" → `python-release-management`, with `python-api-design` if the public surface changed.

---

## 10. Documentation cluster

| Skill | Unique territory |
| --- | --- |
| `python-documentation` | Docstrings, Sphinx, API reference, tutorials, ReadTheDocs |
| `python-community` | CONTRIBUTING, CODE_OF_CONDUCT, issue and PR templates, governance, recognition |
| `python-release-management` | Changelog, migration notes, deprecation notices |

**Routing examples:**

- "Write the docstring for this public function" → `python-documentation`.
- "New contributors keep opening PRs that miss the test requirement" → `python-community`.
- "Users did not notice the renamed argument" → `python-release-management` (migration note), `python-documentation` (the page they read).

---

## 11. LLM cluster

These two point in opposite directions and rarely compete, but the wording in a task can be ambiguous.

| Skill | Direction |
| --- | --- |
| `python-llm-features` | Your application calls a model: prompts, structured outputs, context budgeting, evaluation |
| `python-mcp-servers` | Your server exposes tools or resources to a model client: tool design, error contracts, event loop safety |

**Routing examples:**

- "Add summarisation to the report page" → `python-llm-features`.
- "Expose our ticketing system to Claude" → `python-mcp-servers`.
- "The tool we wrote for the agent hangs the server" → `python-mcp-servers`, which covers keeping blocking work off the event loop with `asyncio.to_thread`.

---

## 12. Stack numbers cluster

`python-web-apps` pins a stack of its own. The other skills assume different numbers. Both sets are internally consistent, and neither cites the other.

| Setting | `python-web-apps` | Elsewhere in the set |
| --- | --- | --- |
| Line length | 100 (`STACK.md`) | 88 in `python-code-quality` and `python-project-setup` |
| Python floor | 3.11 (`STACK.md`) | 3.10 in `python-project-setup` and `python-packaging` |
| Layout | src layout with hatchling (`SKILL.md`, `STACK.md`) | flat `app/` for a deployed application in `python-project-layout` and `python-fastapi` |
| Dev dependencies | `[dependency-groups]` (`STACK.md`) | `[project.optional-dependencies]` in `python-project-setup` and `python-dependencies` |
| Ruff select list | a broader set (`STACK.md`) | the set in `python-code-quality/RUFF_CONFIG.md` and `python-project-setup/PYPROJECT.md` |

**Precedence, in order:**

1. The project's existing config wins, whatever the skills say.
2. On a new project with no stack chosen, follow `python-project-setup` and `python-code-quality`. They hold the defaults.
3. If `python-web-apps` is the chosen reference stack, its line length, Python floor, layout, dependency style and ruff select list all apply. `python-code-quality` and `python-project-setup` then supply the workflow files only, and their competing settings are dropped.
4. Never merge the two sets in one project. Pick the source, and say which one in the pull request.

The 80% against 85% coverage gate splits both ways. `python-ci` states 80% and belongs to the rishapgandhi group. `python-testing` and `python-project-setup` state 85% and belong to wdm0006. `python-library-review` states both, 80% in its Review Dimensions table and 85% in its checklist. Treat 85% as the gate and 80% as the floor a pipeline may enforce while a suite is young.
