# Pitfalls

Each item below is a real pattern pulled from a source repo or article, not a hypothetical.

## 1. Framework types in the core

The single most common break. `gin.Context` must stay in the handler; GORM, `go-redis` and `database/sql` must stay in the secondary adapter. The core should not be able to name a framework type at all.

GoLinuxCloud puts it plainly: keep framework types out of the core. `gin.Context` stays in the handler; GORM and `go-redis` stay in the repository.

> "Leaky Abstractions: Infrastructure details leaking into core." (alamrafiul)

## 2. Persistence concerns on the domain entity

RanchoCooper puts GORM's table name on the entity and admits it in the comment:

```go
// domain/model/example.go
func (e Example) TableName() string { return "example" }
// "This is kept for persistence adapters but is not part of domain logic"
```

If the domain entity knows about the table, the core is coupled to the ORM. Move `TableName` to the adapter-side type, or use a separate persistence struct + mapper.

## 3. A storage concept in the port signature

RanchoCooper's outbound port takes a transaction, so the domain port knows about transactions:

```go
// domain/repo/example.go
type IExampleRepo interface {
    Create(ctx context.Context, tr Transaction, example *model.Example) (*model.Example, error)
    Delete(ctx context.Context, tr Transaction, id int) error
}
```

`Transaction` is a persistence concept. Prefer `context.Context`-carried units of work, or a `UnitOfWork`/`TxManager` port the service composes, so the repository interface stays storage-shaped but transaction-free. See `golang-database` for transaction patterns.

## 4. Package-global services in handlers

RanchoCooper's HTTP handlers reach services through package vars set at startup:

```go
// api/http/example.go
var appFactory *application.Factory
func SetAppFactory(factory *application.Factory) { appFactory = factory }

func CreateExample(ctx *gin.Context) {
    // ...
    result, err = appFactory.CreateExampleUseCase().Execute(ctx, body)
}
```

This is the opposite of "explicit over implicit". Inject the port into a handler struct instead:

```go
type OrderHandler struct{ svc port.OrderService }
func NewOrderHandler(svc port.OrderService) *OrderHandler { return &OrderHandler{svc: svc} }
```

## 5. Core importing an outer layer (inverted arrow)

felipewom's arithmetic core imports the application package to satisfy an interface that the application owns:

```go
// internal/application/core/arithmetic/arithmetic.go
import "github.com/felipewom/go-hexagonal/internal/application/api"
var _ api.Arithmetic = (*Arith)(nil)
```

The dependency arrow now points core → application. Interfaces should be owned by the consumer, and the core is the innermost consumer, so port interfaces belong in the core, not in a layer the core must import.

## 6. Over-abstraction

An interface with exactly one implementation and no test double is cost with no payoff.

GoLinuxCloud's rule: introduce an interface when a boundary is real (a second database, a mock in tests, a future gRPC adapter); avoid interfaces with one implementation forever.

> "Anemic Ports: Ports that are too thin or just data transfer." / "Over-abstraction: Creating too many small ports." (alamrafiul)

Not every injected dependency is a port. Varela's service takes an id generator that is deliberately *not* a port:

> "it is not a port because it only delegate the id generation to another package but it is not used to interact with actors."

## 7. Adapters depending on each other

> "Adapter Coupling: Adapters depending on each other directly." (alamrafiul)

Two adapters that talk to each other bypass the core and hide coupling. Route shared logic through the core or duplicate the small piece.

## 8. Dual-path handlers

RanchoCooper's handlers branch on whether globals were wired:

```go
if example != nil && services != nil && services.ExampleService != nil {
    // new path
} else {
    // "Fall back to original implementation"
    result, err = appFactory.CreateExampleUseCase().Execute(ctx, body)
}
```

Two code paths for one behaviour is a migration that never finished. Wire one path and delete the other.

## 9. Integration tests that are not isolated

felipewom's gRPC test uses `bufconn` (good) but wires the production `db.NewAdapter` (bad); it needs `DB_DRIVER`/`DS_NAME` env vars and a live database.

> The application-layer test is the model to copy: `MockArithmetic` + `MockDbPort` with testify, asserting `AddToHistory` is **not** called when arithmetic fails.

Test the core against ports with fakes/mocks; keep real-infra tests in a separate, tagged integration suite.

## 10. Core that does nothing

felipewom's "domain" is a stateless calculator with no entities, and its `Application` type is simultaneously the use-case layer and the inbound port implementation. Hexagonal buys isolation of business rules; if there are no rules and no state, a flat handler is simpler; see the size threshold in `golang-project-layout`.

## Cost, stated honestly

Hexagonal is not free:

> "Too complex for small or short-term projects." / "Performance overhead: adding extra components trigger extra calls to functions." (Varela)

> "More initial setup and boilerplate ... Can be overkill for simple applications ... Requires discipline to maintain boundaries." (alamrafiul)

Introduce it when the domain has rules worth protecting and the service will grow. Not before.
