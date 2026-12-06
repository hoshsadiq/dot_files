---
name: golang-hexagonal-arch
description: 'Hexagonal architecture (ports and adapters) for Go services: the layer model, the inward dependency rule, where ports and adapters belong, composition-root wiring, testing the core in isolation, and enforcing the import direction with depguard, go-arch-lint or an import-graph test. Use when designing, reviewing or refactoring a Go service into ports and adapters, deciding where an interface or an adapter belongs, keeping the domain free of framework imports, or adding an architecture test. Not for the Java/Kotlin enforceable-layer model (guideline-hexagonal-arch), project-size thresholds and base layout (samber/cc-skills-golang@golang-project-layout), or the condensed overview (samber/cc-skills-golang@golang-design-patterns).'
---

# Go Hexagonal Architecture (Ports & Adapters)

One rule, then a lot of discipline: dependencies point inward. Adapters depend on the core; the core depends on nothing outside itself.

## When to use

Use it when the service has real domain rules and at least one of:

- several external systems behind it (database, cache, queue, third-party API), or
- more than one entry point (HTTP + gRPC + consumer + CLI).

Do not use it for CRUD, scripts, small CLIs or short-lived projects.

> "Too complex for small or short-term projects." (Varela)
>
> "avoid interfaces with one implementation forever." (GoLinuxCloud)

Size threshold and base layout: `samber/cc-skills-golang@golang-project-layout`.

## The rule

> "imports point inward. handler and repository may import core; core must not import handler or repository." (GoLinuxCloud)

The core is technology-agnostic; "the existence of other things in the outside should be completely ignored" (Varela). Nothing under `core/` may import Gin, gRPC, GORM, `database/sql`, `go-redis` or an adapter package.

## Layers

| Layer | Package | Holds | May import |
|---|---|---|---|
| Domain | `core/domain` | entities, value objects, domain errors | stdlib, domain |
| Ports | `core/port` | interfaces (incoming + outgoing) | domain |
| Service | `core/service` | use cases; implements incoming ports | domain, ports |
| Primary adapter | `adapter/primary` | HTTP, gRPC, CLI, consumer | ports, domain |
| Secondary adapter | `adapter/secondary` | database, cache, queue, external APIs | ports, domain |
| Composition root | `cmd/<name>/main.go` | builds adapters, injects, runs | everything |

Default tree and the naming variants the sources use: [layout-variants.md](references/layout-variants.md).

## Ports belong to the consumer

- **Incoming (driving) ports** are what the outside calls into, e.g. `OrderService`. Primary adapters depend on these.
- **Outgoing (driven) ports** are what the core calls out to, e.g. `OrderRepository`, `PaymentGateway`. The service depends on these; secondary adapters implement them.
- Define them **in the core**, because the core is the consumer that decides which interactions it needs.

> "the ports belongs to the core. It is important, due to the core is the one who define which interactions are needed to achieve the business logic goals." (Varela)

Not every injected dependency is a port. A dependency is a port only when it crosses an actor boundary; see [pitfalls.md](references/pitfalls.md) item 6.

## Wiring

Build concrete adapters in `main` and inject them as ports. Manual constructors when the graph is small; a DI library when it is not.

```go
// cmd/server/main.go
db, _ := sql.Open("postgres", dsn)
orders := postgres.NewOrderRepo(db)   // secondary adapter -> outgoing port
svc := service.NewOrderService(orders) // service -> incoming port
h := http.NewOrderHandler(svc)        // primary adapter
```

→ See `samber/cc-skills-golang@golang-dependency-injection` for the options; `golang-google-wire`, `golang-uber-fx`, `golang-samber-do` and `golang-uber-dig` for specific libraries. Never wire through package globals ([pitfalls.md](references/pitfalls.md) item 4).

## Testing

Test the **core against ports** with fakes or mocks: no database, no HTTP. Keep real-infrastructure tests in a separate, tagged suite.

- Service tests: mock the outgoing ports; assert the business rules and that side effects fire only when they should.
- Domain tests: plain unit tests on entities and value objects.
- Adapter tests: the repository against a real (containerised) database; the handler against a real `httptest`/`bufconn` server, never the production database.

→ See `samber/cc-skills-golang@golang-testing` and `golang-stretchr-testify`.

## Enforce it

Interfaces and folders do not stop a stray import. Add a mechanical check so `core/` cannot import `adapter/` or a framework. This is the Go equivalent of the layer test in `guideline-hexagonal-arch`.

[enforcement.md](references/enforcement.md) covers three approaches, easiest first:

- **depguard** (golangci-lint): deny `core/` importing frameworks or adapters, with no new tool.
- **go-arch-lint**: declare components and their allowed dependencies.
- **import-graph test**: a `go test` over `golang.org/x/tools/go/packages` that fails on a forbidden edge.

→ See `samber/cc-skills-golang@golang-lint` for the golangci-lint setup.

## Pitfalls

Real ones, each with a source: framework types in the core, `TableName` on the entity, transactions in the port signature, package-global handlers, the core importing an outer layer, over-abstraction, adapter coupling, dual-path handlers, and un-isolated integration tests.

→ [pitfalls.md](references/pitfalls.md)

## Domain purity checklist

- [ ] `core/` imports only stdlib and other `core/` packages.
- [ ] No framework, ORM, driver or adapter type in any core signature.
- [ ] Ports are named after capabilities, not technologies.
- [ ] Adapter structs are unexported; constructors return the port interface.
- [ ] Every port has a real consumer and, ideally, a test double.
- [ ] The dependency check runs in CI.

## Related

- `guideline-hexagonal-arch`: the Java/Kotlin enforceable-layer model; this skill borrows its enforcement idea.
- `samber/cc-skills-golang@golang-design-patterns`: condensed Go overview; its hexagonal-architecture reference is the short version of this skill.
- `samber/cc-skills-golang@golang-project-layout`: size thresholds and `cmd/`/`internal/` conventions.
- `samber/cc-skills-golang@golang-refactoring`: moving existing code into these layers.
- Onion and Clean are the same idea with named rings. Onion adds domain-service and application-service layers around the core; Clean renames domain model to entity and application service to use case. → See `samber/cc-skills-golang@golang-design-patterns` for the DDD and Clean Architecture guides.
