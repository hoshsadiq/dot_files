# OneCLI, self-hosted

The vault and MITM gateway that holds the credentials a sandbox must never see.
An agent sends every HTTPS call through the gateway, which adds the key on the
way out. The sandbox holds a connect token and nothing else.

`docker-compose.yml` is vendored from `onecli/onecli` at `docker/docker-compose.yml`
(Apache-2.0), pinned in `.env` with `ONECLI_VERSION`. Re-copy it to upgrade and
diff against this one, because of the one local change below.

## Running it

```bash
mise run onecli:env    # writes the secrets file once, with fresh secrets
mise run onecli:up     # starts it, returns once the gateway answers
mise run onecli:apply  # matches the running stack to the pin
mise run onecli:pin    # moves the pin only, e.g. onecli:pin 3.1.0
mise run onecli:status # services, health, egress, GitHub app
mise run onecli:down   # stops it, keeping the vault
mise run onecli:backup # copies the key and dumps the volume
```

Open `http://127.0.0.1:10254` and create the owner account at once: until one
exists, the first visitor becomes the owner.

All of these are one-line wrappers around `bin/onecli-stack` at the repo root,
which is the only place that knows how this machine runs the stack.

## The two irreplaceable things

`SECRET_ENCRYPTION_KEY` decrypts every stored value, and the vault itself lives
in the `onecli_pgdata` volume. Lose either and the credentials are gone.

- The key lives at `~/.config/onecli/stack.env`, mode 0600, outside every
  checkout. `.env` beside this file is a symlink to it, and it is gitignored, so
  no branch can take it with it.
- `mise run onecli:backup` copies the key and dumps the volume into
  `~/.config/onecli/backups/<timestamp>/`. It prints sizes, never values. Keep a
  copy of that directory somewhere that is not this machine.
- `mise run onecli:adopt` rebuilds the secrets file from a running stack, which
  is the way back if the file is lost and the vault is still there.
- `mise run onecli:env` will not generate a new key once the vault volume holds
data, and it will not do it blind either: if podman cannot be asked whether the
volume exists, it refuses rather than guess. A new key orphans the vault without
saying so.
- An existing machine that still has secrets in a regular `.env` beside this file
keeps them. `onecli:env` moves that file under `~/.config/onecli/` with every key
intact, and keeps a copy of it in the backups directory before the move.

## Upgrading

```bash
mise run onecli:upgrade 3.1.0
```

That backs up first, moves `ONECLI_VERSION`, brings the stack up, and proves the
volume and its item count survived before reporting the version the gateway now
answers with. The pin stays where you put it. Migrations run forward, so going
back to an older pin may find a newer schema: restore from the backup.

## Two local departures from upstream

**The api healthcheck is declared here.** Upstream relies on `HEALTHCHECK` in
the Dockerfile, which podman ignores, so `web` and `gateway` wait on
`condition: service_healthy` forever. The probe is the same endpoint.

**`ONECLI_BIND_HOST` is set explicitly.** It stayed at loopback, and that is
enough: the podman machine forwards the published port, so a sandbox reaches the
gateway at `host.containers.internal:10255`, and a request from the LAN is
refused. Measured, once with the default and once from another container.

## What the sandbox gets

`HTTPS_PROXY=http://host.containers.internal:10255`, the gateway's CA bundle,
and the connect token from `onecli connect`. Per-service tokens, SigV4 signing
and approvals all happen on this side of the boundary.
