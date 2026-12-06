# Python skills: catalog by category

33 skills, grouped by what they cover. `python-how-to` holds the intent-to-skill table and [disambiguation.md](disambiguation.md) holds the boundary tables. Each skill's own description lives in its SKILL.md frontmatter, which is the text the harness shows, so this file does not repeat it.

## Foundations

Scaffolding, structure, and the everyday quality tools.

`python-project-setup` · `python-project-layout` · `python-code-quality` · `python-error-handling` · `python-dependencies`

## Quality and security

Testing, audits, access control, and a whole-library assessment.

`python-testing` · `python-security` · `python-auth` · `python-library-review`

## Architecture and data

Library API design, the database layer, schema changes, background work, service boundaries, and heavy dependencies kept off cheap paths.

`python-api-design` · `python-database` · `python-migrations` · `python-async` · `python-microservices` · `python-lazy-dependencies`

## Web and frameworks

Four framework skills, the reference stack that sits above them, and command-line tools.

`python-fastapi` · `python-django` · `python-drf` · `python-flask` · `python-web-apps` · `python-cli`

## Operations

Pipeline, deployment, production signals, and rollout controls.

`python-ci` · `python-deployment` · `python-observability` · `python-logging` · `python-performance` · `python-feature-flags`

## LLM

Both directions: an application that calls a model, and a server that exposes tools to one.

`python-llm-features` · `python-mcp-servers`

## Shipping a library

Packaging, releases, documentation, and community files.

`python-packaging` · `python-release-management` · `python-documentation` · `python-community`

---

## Where the skills come from

Sixteen skills come from [wdm0006/python-skills](https://github.com/wdm0006/python-skills), which covers library development and a production web stack. Seventeen come from [rishapgandhi/python-skills](https://github.com/rishapgandhi/python-skills), which supplies the four framework skills and the cross-cutting operational topics. Both are MIT, and the two notices sit beside this file as [LICENSE-wdm0006.txt](../LICENSE-wdm0006.txt) and [LICENSE-rishapgandhi.txt](../LICENSE-rishapgandhi.txt).

Every skill here records its origin in `metadata`: repo, path, ref, date, and licence. The vendored Go skills in this hub use `github-repo`, `github-path` and `github-ref` instead, and the `prek` skill uses those keys too. The Python refs are commit shas. The Go refs are tags.

A tag can be moved by its owner, so a diff against a tag compares against whatever that tag points at today. Each Go skill records an immutable subtree sha as well, which `codeload` cannot fetch, so the tool cannot use it. The tree sha is the value to check by hand if a Go diff ever looks wrong.

The seventeen rishapgandhi descriptions were written here, each a summary sentence plus a "Use when" clause. Six files from that repo's `skills/common/` were left out: `code-style`, `code-style-index`, `llm-patterns`, `performance`, `security` and `testing`. `python-code-quality` owns style, ruff and mypy in this hub. The wdm0006 skills cover LLM features, performance, security and testing, so those topics route there.

## What differs from upstream

`vendored-skill-diff.sh` fetches each recorded ref and diffs the copy against it. It is on `bin/` and therefore on PATH, and it also runs as `bin/vendored-skill-diff.sh` from the repo root. Across the whole hub it reports fourteen differences in twelve skills, thirteen of them in this set. Every one is intended:

- Frontmatter is rebuilt for this hub on all 33, and never compared.
- References to renamed siblings are retargeted in `python-api-design`, `python-llm-features`, `python-packaging`, `python-testing`, `python-project-setup/PYPROJECT.md` and `python-project-setup/CI.md`. For example `managing-python-releases` becomes `python-release-management`.
- `python-dependencies` and `python-microservices` replace one upstream organisation name with `acme-`.
- `python-fastapi`, `python-django`, `python-drf` and `python-flask` point at `python-code-quality` in place of the upstream `skills/common/` files.
- `python-llm-features` replaces an upstream cross-reference to a Go skill that is not vendored here with the equivalent Python rule.
- `python-microservices` lists the four vendored prerequisite skills in place of four upstream filenames.
- `golang-how-to` also differs from its upstream, from work that predates this set.

Anything else the tool prints is drift, and wants a look before it is kept. The tool refuses a recorded ref or path containing a traversal, and it refuses a repo recorded as a URL on any host other than github.com. A scp-style remote is not a URL, so it reaches the fetch and fails there instead.

## Known upstream defects, left as they are

The bodies are kept verbatim, so these come with them. None breaks anything, and fixing one would end the byte-for-byte property.

- `python-ci` sets `POETRY_VERSION` and never uses it, and its workflow template has no dependency cache or test matrix although its own rules ask for caching.
- `python-library-review` states 80% coverage in its Review Dimensions table and 85% further down. `python-ci` states 80% while `python-testing` and `python-project-setup` state 85%.
- `python-code-quality/RUFF_CONFIG.md` carries a per-file ignore for `S101` while the bandit rule set is not in the select list.
- `python-release-management/scripts/bump_version.py` has a `main` at cyclomatic complexity 17, against a limit of 10.
- `python-security/VULNERABILITIES.md` contains a synthetic `sk-live-` string as a bad-practice example.
- `python-security` instructs `semgrep --config auto`, which downloads its rule set at run time rather than reading one from the repo.
- `python-security/CI_SECURITY.md` shows an `eval` line carrying a rule-scoped suppression, as an example of what to avoid.
- `python-flask`'s base `Config` falls back to a development `SECRET_KEY`, while its production class requires the environment variable and fails without it.
- Two wdm0006 descriptions name something their body does not cover: `python-code-quality` promises refactoring, and `python-lazy-dependencies` promises embedded databases. Both descriptions are upstream verbatim, and the bodies are the source of truth.
