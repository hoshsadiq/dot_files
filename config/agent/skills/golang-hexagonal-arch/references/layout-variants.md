# Layout variants

Every source agrees on the dependency direction and disagrees on where the folders go. Pick one and stay consistent; the names matter less than the direction.

## Canonical default

```
internal/
  core/                 # the hexagon: no framework, driver or adapter imports
    domain/             # entities, value objects, domain errors
    port/               # interfaces, split by direction
      incoming.go       #   primary / driving ports (what the outside calls)
      outgoing.go       #   secondary / driven ports (what the core calls out to)
    service/            # use cases: implement the incoming ports, depend on outgoing ports
  adapter/
    primary/            # driving adapters: HTTP, gRPC, CLI, consumer
    secondary/          # driven adapters: Postgres, Redis, Stripe, S3
cmd/
  <entrypoint>/main.go  # composition root: build adapters, inject, run
```

`internal/` keeps the core unimportable from outside the module, which is the point.

## What the sources do

| Source | Core | Ports | Adapters | Notable |
|---|---|---|---|---|
| samber `golang-design-patterns` ref | `internal/domain`, `internal/service` | `internal/port/{incoming,outgoing}.go` | `internal/adapter/{primary,secondary}` | flat core, not nested under `core/` |
| GoLinuxCloud | `internal/core/{domain,ports,services}` | `internal/core/ports` | `internal/adapters/{handler,repository}` | plural names |
| Matías Varela | `internal/core/{domain,ports,services/<name>}` | `internal/core/ports/{repositories,services}.go` | `internal/handlers`, `internal/repositories` | adapters not wrapped in `adapters/` |
| alamrafiul | `internal/core/{domain,port,service}` | `internal/core/port/{input,output}.go` | `internal/adapter/{input,output}` | singular; explicit input/output split |
| felipewom | `internal/application/{api,core/<biz>}` | `internal/ports/{left,right}.go` | `internal/adapters/framework/{left,right}` | classic left/right naming |
| RanchoCooper | top-level `domain/{model,repo,service}`, `application/` | `domain/repo`, `domain/service` | top-level `adapter/repository/{mysql,...}`, `api/{http,grpc}` | no `internal/`; DDD-flavoured |

## Naming

- **Ports**: name them after the capability the core needs, not the technology. `OrderRepository`, `PaymentGateway`, `UserService`, never `PostgresRepo` or `StripeClient` (those are adapters).
- **Inbound vs outbound**: the sources use `incoming`/`outgoing`, `input`/`output`, `primary`/`secondary`, or `left`/`right`. All mean the same split. Pick one pair.
- **Adapters**: name by technology + role (`PostgresOrderRepo`, `HTTPHandler`, `StripePayment`) and place by direction (`adapter/secondary/postgres`).
- **Unexported adapter structs**: `func NewOrderRepo(db *sql.DB) port.OrderRepository` returns the port, not `*OrderRepo`. The concrete type stays private to the package. (felipewom, alamrafiul, RanchoCooper all do this.)

## Which to choose

- One Go module, one team: the canonical default above. It matches 3 of the 4 articles and keeps `domain`, `port` and `service` visibly inside one core.
- Want the smallest diff from an existing layout: felipewom's `ports/{left,right}.go` + `adapters/framework/{left,right}` is the textbook name and a drop-in for a service that already has `internal/`.
- DDD with aggregates, events and rich entities: RanchoCooper's split (`domain/model`, `domain/repo`, `domain/service`, `domain/event`), but keep its `I`-prefixed names and package globals out (see [pitfalls.md](pitfalls.md)).
