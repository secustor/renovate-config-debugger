# Docker Compose

Runs the app on <http://localhost:8080>. From this directory:

```bash
docker compose up app           # the published image
docker compose up --build app   # built from this checkout
```

## Sign in with GitHub (optional)

Sign-in needs your own GitHub App and the `oauth-proxy` service.

1. Create the GitHub App as described in the
   [provisioning guide](../../../packages/oauth-worker/README.md#provisioning).
2. Uncomment and fill in both `environment` blocks in
   [`docker-compose.yml`](docker-compose.yml).
3. Start both services with `docker compose up`.

The [root README](../../../README.md#self-hosting-docker) lists every variable.
