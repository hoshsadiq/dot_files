# Enforcing the dependency rule

Interfaces and folder names do not stop a stray import. Make the rule mechanical, or it will decay. Three options below, easiest first. This is the Go counterpart to the layer test in `guideline-hexagonal-arch` (which uses a Kotlin `ModuleHexagonalArchitectureTest.kt`).

## 1. depguard (golangci-lint)

Pick this if you already run golangci-lint: no new binary, one config block.

depguard v2 has been the default schema since golangci-lint **v1.53.0** (use >= v1.53.2; v1.53.0 had a GOROOT bug). In golangci-lint v2.x the key is `linters.settings.depguard` (v1 used `linters-settings`).

```yaml
# .golangci.yml
linters:
  settings:
    depguard:
      rules:
        core-must-not-import-adapters:
          list-mode: lax
          files:
            - "**/internal/core/**/*.go"   # the importing files this rule applies to
          deny:
            - pkg: "github.com/you/proj/internal/adapter"
              desc: "core must not import adapters (dependency rule)"
            - pkg: "database/sql"
              desc: "core must stay persistence-agnostic"
            - pkg: "net/http"
              desc: "core must stay transport-agnostic"
            - pkg: "github.com/gin-gonic/gin"
              desc: "no web framework in the core"
```

Semantics that matter:

- `files` selects the **importing** files. `deny` matches the **imported** path. So the rule reads "files under `internal/core/**` may not import X".
- `deny` entries must be **objects** with `pkg` and `desc`, not a map. (The standalone depguard binary uses a map; using that shape under golangci-lint panics.)
- Internal packages must be written as the **full module path** (`github.com/you/proj/internal/adapter`), because `deny` matches the import path, not the relative directory.
- `list-mode: lax` is a safe default; see the golangci-lint docs for `original` and `strict`.

Caveat: depguard is a **per-file deny list**, not a graph checker. It enforces the dependency rule directly but does not compute transitive component edges. That is enough for hexagonal.

Docs: https://golangci-lint.run/docs/linters/configuration/

## 2. go-arch-lint

Pick this when you want a real component graph. Schema version **3**, Go 1.25+.

```yaml
# .go-arch-lint.yml
version: 3
workdir: internal

components:
  core:    { in: core/** }
  port:    { in: port/** }
  adapter: { in: adapter/** }

commonComponents:
  - port

deps:
  core:
    mayDependOn:
      - port          # core may point only at its own ports
  adapter:
    mayDependOn:
      - core
      - port
```

There is no `core -> adapter` edge, so such an import is a violation.

```bash
go-arch-lint check        # from the module root
```

Exit code `0` on success, `1` on violations, and it prints the offending import chain. `go-arch-lint graph` renders the dependency graph.

Repo: https://github.com/fe3dback/go-arch-lint

## 3. Import-graph test or `go list -deps`

The zero-dependency option. `go list -deps` walks the transitive closure, so a core package that reaches a driver through a helper is still caught.

A ready-to-run script is in [check-core-imports.sh](../assets/check-core-imports.sh):

```bash
./assets/check-core-imports.sh ./internal/core/...
```

For an in-`go test` check, use [matthewmcnew/archtest](https://github.com/matthewmcnew/archtest), which wraps `golang.org/x/tools/go/packages`:

```go
func TestCoreDependencies(t *testing.T) {
    archtest.Package(t, "github.com/you/proj/internal/core/...").
        ShouldNotDependOn("github.com/you/proj/internal/adapter")
}
```

A failing run prints the dependency chain, which is usually enough to find the leak.

## Which to pick

| Situation | Use |
|---|---|
| Already run golangci-lint | depguard |
| Want a component graph and a second tool is fine | go-arch-lint |
| No third-party tooling allowed | `go list -deps` script, or archtest in a test |

Whatever you choose, run it in CI. A rule that only runs when someone remembers is not a rule.
