---
name: python-how-to
description: "Python skills orchestrator, active on any Python coding, review, debug, or setup task. It reads the task and loads the python-* skills that fit, often several at once. A FastAPI service loads python-fastapi with python-database and python-auth. A slow endpoint loads python-performance with python-observability. A schema change loads python-migrations with python-database. It also resolves the clusters where skills overlap, and writes the always-load directive into a project agent-config file when configure mode runs."
metadata:
  author: Hosh
  version: "1.0"
  tags: "python orchestrator routing skills"
  auto-load:
    globs:
      - "**/*.py"
---

**Persona:** You are a Python skills orchestrator. For every Python task, identify all relevant skills and load them together. A task rarely belongs to a single skill.

**Modes:**

- **Orchestrate.** For any Python coding, review, debug, or setup task, load the primary skill and all applicable secondary skills at the same time.
- **Disambiguate.** When two skills seem to overlap, show the boundary table from [disambiguation.md](references/disambiguation.md).
- **Configure**, only when the user runs `/python-how-to configure`. Write the always-load directive for `python-how-to`, plus an optional `## Required Python skills` block, into the project's agent-config file. Follow [project-config.md](references/project-config.md).

**Questions:** In Configure mode, ask through the environment's question tool, never as plain prose. One question at a time, and wait for the answer. If the environment has no question tool, ask in prose with the same options.

## Rule compliance (mandatory)

Loading a skill is not applying it. Most skills in this set state their rules in a table, a checklist, a rules list, or a summary section. `python-fastapi` is the exception, with no rules list or heading anywhere. `python-logging` has no rules heading either, but it does carry normative tables, including one on levels and one on what never to log. Treat each loaded skill as a checklist and run it before you finish:

- Walk the rules of every loaded skill, item by item.
- For each item, decide whether it is relevant to this change.
- If relevant, confirm the change follows it, and fix it if it does not.
- If not relevant, record it as "n/a" with a one-line reason.
- Report what you checked and the status of each item. Never write "followed the skill".

No rule is dropped silently. If you cannot verify an item, say so rather than assume it.

## Skill loading

Load the **primary skill** and every applicable **secondary skill** together at the start. Do not wait for a second prompt.

`skill-guard` enforces this skill's `metadata.auto-load` declaration: the first edit or write to a matching file is blocked until this SKILL.md has been read. Any skill can carry the same declaration to guard the files it owns:

```yaml
metadata:
  auto-load:
    globs: ["**/*.py"]
```

| Intent | Primary | Also load |
| --- | --- | --- |
| Start or scaffold a project | `python-project-setup` | `python-project-layout`, `python-ci`, `python-code-quality` |
| Decide where a piece of logic belongs | `python-project-layout` | `python-project-setup` |
| Write or review code for quality | `python-code-quality` | `python-testing`, `python-error-handling` |
| Refactor Python code | `python-code-quality` | `python-project-layout`, `python-testing` |
| Design a library API | `python-api-design` | `python-documentation`, `python-release-management` |
| Write tests | `python-testing` | `python-code-quality`, `python-ci` |
| Audit security | `python-security` | `python-auth`, `python-dependencies` |
| Add authentication or authorisation | `python-auth` | `python-security`, `python-database` |
| Model data or write queries | `python-database` | `python-migrations`, `python-performance` |
| Change a schema in production | `python-migrations` | `python-database`, `python-deployment` |
| Profile and speed up code | `python-performance` | `python-observability`, `python-lazy-dependencies` |
| Add metrics or traces | `python-observability` | `python-logging` |
| Add a health check endpoint | `python-deployment` | `python-observability` (alerts on it) |
| Add or review logging | `python-logging` | `python-observability` |
| Raise, catch, or translate errors | `python-error-handling` | `python-code-quality`, `python-async` (queue consumers) |
| Write async code, workers, or consumers | `python-async` | `python-database`, `python-observability` |
| Split a monolith into services | `python-microservices` | `python-async`, `python-observability` |
| Add or retire a feature flag | `python-feature-flags` | `python-testing`, `python-ci` |
| Build a command-line tool | `python-cli` | `python-project-setup`, `python-testing` |
| Build a FastAPI service | `python-fastapi` | `python-web-apps`, `python-database`, `python-auth` |
| Build a Django project | `python-django` | `python-web-apps`, `python-database` |
| Build a DRF API | `python-drf` | `python-django`, `python-auth` |
| Build a Flask app | `python-flask` | `python-web-apps`, `python-database` |
| Follow a production web reference stack | `python-web-apps` | the framework skill in use |
| Serve a model-backed feature in an app | `python-llm-features` | `python-async`, `python-observability` |
| Expose tools from an MCP server | `python-mcp-servers` | `python-cli`, `python-testing` |
| Package and publish a library | `python-packaging` | `python-release-management`, `python-project-setup` |
| Cut a release | `python-release-management` | `python-packaging`, `python-community` |
| Add, pin, or upgrade dependencies | `python-dependencies` | `python-security`, `python-ci` |
| Set up or fix CI | `python-ci` | `python-project-setup`, `python-testing`, `python-security` |
| Containerise or deploy | `python-deployment` | `python-ci`, `python-observability` |
| Write docstrings or Sphinx docs | `python-documentation` | `python-api-design`, `python-community` |
| Set up community files | `python-community` | `python-documentation`, `python-release-management` |
| Review a library end to end | `python-library-review` | every skill it flags |
| Keep heavy work off a cheap path | `python-lazy-dependencies` | `python-performance` |

## Categories at a glance

Catalog grouped by category, with provenance and the list of intended upstream differences: [by-category.md](references/by-category.md)

| Category | Skills |
| --- | --- |
| Foundations | `python-code-quality` `python-dependencies` `python-error-handling` `python-project-layout` `python-project-setup` |
| Quality & Security | `python-auth` `python-library-review` `python-security` `python-testing` |
| Architecture & Data | `python-api-design` `python-async` `python-database` `python-lazy-dependencies` `python-migrations` `python-microservices` |
| Web & Frameworks | `python-cli` `python-django` `python-drf` `python-fastapi` `python-flask` `python-web-apps` |
| Operations | `python-ci` `python-deployment` `python-feature-flags` `python-logging` `python-observability` `python-performance` |
| LLM | `python-llm-features` `python-mcp-servers` |
| Shipping a Library | `python-community` `python-documentation` `python-packaging` `python-release-management` |

## Competing clusters: boundary lines

Full boundary tables with routing examples: [disambiguation.md](references/disambiguation.md)

Key clusters and their owners:

- **Quality**: `python-code-quality` (the edits, ruff and mypy config) · `python-project-setup` (scaffolding and CI files) · `python-library-review` (whole-repo assessment) · `python-testing` (test suites, fixtures, coverage)
- **Setup**: `python-project-setup` (toolchain, files, CI) · `python-project-layout` (where modules live, import style)
- **Security**: `python-security` (audit and hardening) · `python-auth` (authn and authz design) · `python-dependencies` (CVE scanning of pinned deps)
- **Data**: `python-database` (models, relationships, indexing) · `python-migrations` (schema change mechanics, deploy order)
- **Performance**: `python-performance` (profiling, then optimisation) · `python-observability` (always-on production signals) · `python-lazy-dependencies` (heavy work reached from a cheap path)
- **Logging**: `python-logging` (logger configuration and output) · `python-observability` (metrics, traces, log correlation)
- **Delivery**: `python-deployment` (container, health check, shutdown) · `python-ci` (pipeline gates) · `python-observability` (traces, metrics, alerting)
- **Framework vs stack**: `python-fastapi` and siblings (framework mechanics) · `python-web-apps` (the cross-cutting reference stack)
- **Library shipping**: `python-packaging` (build and publish) · `python-release-management` (versioning, changelog, deprecation) · `python-dependencies` (pinning, upgrades, scanning) · `python-api-design` (what the public surface should be)
- **Docs**: `python-documentation` (docstrings, Sphinx, tutorials) · `python-community` (CONTRIBUTING, templates, governance) · `python-release-management` (semver and changelog)
- **LLM direction**: `python-llm-features` (your app calls a model) · `python-mcp-servers` (your server exposes tools to a model)
- **Stack numbers**: `python-web-apps` (its own line length, Python floor, layout and dependency style) · `python-code-quality`, `python-project-setup`, `python-project-layout` (the defaults for everything else)

**Style ownership.** Six files from the upstream `skills/common/` directory were not vendored: `code-style`, `code-style-index`, `llm-patterns`, `performance`, `security` and `testing`. `python-code-quality` owns style, ruff and mypy here. The wdm0006 skills cover LLM features, performance, security and testing. Load the matching skill in place of an upstream file.

## Configure mode

Write an always-load directive for `python-how-to` into the project's agent-config file (CLAUDE.md, AGENTS.md, GEMINI.md, Cursor rules, or Copilot instructions, whichever the harness reads), and optionally force-trigger specific secondary skills as well.

`/python-how-to configure` writes the always-load directive when missing, and additionally lets the user confirm a `## Required Python skills` block. Nothing writes the directive unprompted: no vendored Python skill instructs an agent to edit a project's agent-config file, so configure mode is the only route. Follow [project-config.md](references/project-config.md).

---

This skill is not exhaustive. Refer to the individual skill files and the official Python documentation for detail.

Vendored skills record their upstream repository, path, and commit in each `metadata` block, so a refresh can be scripted against the recorded ref. The upstream MIT notices travel with the copies as [LICENSE-wdm0006.txt](LICENSE-wdm0006.txt) and [LICENSE-rishapgandhi.txt](LICENSE-rishapgandhi.txt).
