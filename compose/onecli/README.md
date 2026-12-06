# OneCLI, self-hosted

The vault and MITM gateway that holds the credentials a sandbox must never see.
An agent sends every HTTPS call through the gateway, which adds the key on the
way out. The sandbox holds a connect token and nothing else.

`docker-compose.yml` is vendored from `onecli/onecli` at `docker/docker-compose.yml`
(Apache-2.0), pinned in `.env` with `ONECLI_VERSION`. Re-copy it to upgrade and
diff against this one, because of the one local change below.

## Running it

```bash
mise run onecli:env     # writes .env with fresh secrets, never overwrites
mise run onecli:up      # pulls the pinned images and waits for health
mise run onecli:status
mise run onecli:down
```

Open `http://127.0.0.1:10254` and create the owner account at once: until one
exists, the first visitor becomes the owner.

`.env` is gitignored. `SECRET_ENCRYPTION_KEY` encrypts every stored value, so a
copy of it belongs in your password manager.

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
