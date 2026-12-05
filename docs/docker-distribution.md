# Docker distribution

The app image runs the **same npm platform and executor artifact** as a Linux
installation. The default command is `start --mode host`: a CLI supervisor starts
independent platform and executor-manager processes; the manager connects project
runners through HTTP. Executors do not open the product database. No Docker CLI,
Docker socket, privileged container or separate executor image is needed in this
mode. Linux amd64 is the initial qualification target; other architectures and
browser/plugin-specific system dependencies are not qualified by this recipe.

## Build and run

From this repository's selected source revision:

```sh
docker build --pull -t orgsdk:local .
npm run setup:platform
npm run test:container -- orgsdk:local

docker volume create orgsdk-data
docker run -d --name orgsdk --restart unless-stopped \
  --cap-drop=ALL --security-opt=no-new-privileges \
  -p 127.0.0.1:8080:8080 \
  --mount type=volume,source=orgsdk-data,target=/var/lib/orgsdk \
  orgsdk:local
```

These are preparation/verification commands, not a claim an image has been built
or published. `ghcr.io/orgsdk/orgsdk` is the **proposed release destination**, not
an available image established by this change. A consumer must use a separately
approved, built and qualified `ghcr.io/orgsdk/orgsdk@sha256:DIGEST`, not a guessed
tag. The Dockerfile currently pins Node 22.22.0 by version tag, not base digest;
record the resolved base and resulting image digest for each release.

Open `http://127.0.0.1:8080` and complete workspace/account/project setup. Setup
registers the hostname you use, not arbitrary service aliases. Keep the service
private until its owner completes setup. There is no baked-in owner password,
API token or automatic setup. `scripts/start.sh` / `docker compose up --build`
use this mode too. The existing Compose project and `bun-data` volume names are
retained to avoid silently selecting new storage.

**Trust boundary:** “host” means the executor's current OS account, which here
is the container's `orgsdk` user (UID/GID 10001), not the Docker host. Trusted
code/plugins can access that user's container filesystem and network, including
private installation material. The process/HTTP boundary is not a sandbox between
untrusted jobs and control-plane secrets. Do not mount host files, Docker sockets,
or another service's secrets into this container. Do not give Hermes a socket.
Use a separately isolated, explicitly registered executor for untrusted work.
Optional plugin browser binaries/system dependencies are not included.

## Command and integration contract

- Entrypoint: `/usr/bin/tini -- /opt/orgsdk/node_modules/.bin/orgsdk`.
  Default arguments: `start --mode host`. Docker arguments replace the default:
  `IMAGE server` runs platform-only; `IMAGE executor --help` exposes the separate
  executor CLI; `IMAGE migrate`, `IMAGE healthcheck`, `IMAGE backup DESTINATION`
  and `IMAGE restore SOURCE` use the existing npm CLI. `/usr/local/bin/orgsdk` is a
  compatibility symlink so existing Compose backup/restore scripts retain their
  command path. Never start a second server against the same data directory.
- Container HTTP port **8080**, `HOST=0.0.0.0`, `PORT=8080`. Publish loopback or
  attach to a private stack network behind a trusted reverse proxy. A network
  alias such as `http://orgsdk:8080` alone does not register that hostname as a
  workspace; preserve the registered public Host on authenticated client calls.
- Persistent mount **`/var/lib/orgsdk`**, `ORGSDK_DATA_DIR=/var/lib/orgsdk`.
  Database: `orgsdk.sqlite3`; matching `encryption.key`; private manager bootstrap
  credential: `local-executor.token`; executor project data:
  `executor/agents/`. Preserve the entire installation, including executor data.
  A named volume inherits image-directory ownership; an existing bind mount must
  be writable by UID/GID 10001. Never make credentials world-readable to fix it.
- Health: `GET /trpc/system.health` (native tRPC envelope
  `result.data.status == "ok"`), or
  `docker exec orgsdk /opt/orgsdk/node_modules/.bin/orgsdk healthcheck`.
  Docker healthcheck runs every 15s, timeout 5s, initial grace 30s. Health is shallow:
  it does not prove owner setup, project registration or successful execution.
- Web UI setup/login use browser sessions and CSRF; management APIs are native
  `/trpc`, not retired `/api` endpoints. Setup is hostname-bound. There is no
  admin/bootstrap bearer token for product clients. The manager bootstrap token
  is not client authority and must not be copied to Hermes.
- MCP endpoint **`/mcp/`**, JSON-RPC over HTTP POST, protocol **2025-03-26**;
  use `Content-Type: application/json`, `Accept: application/json` and
  `Authorization: Bearer <scoped-client-token>`. Obtain a scoped client token and
  project grants through the owner UI. Use least privilege (`catalog:read`,
  `code:execute`, `runs:read`, `actions:write`, `actions:test`, `actions:run`,
  `runs:cancel` only as needed); revoke it in the owner UI. A container-network
  client must address the registered hostname or set its exact Host header.
  Unauthenticated protected data is denied; no public MCP authority is created.
- For HTTPS, set **`ORGSDK_PUBLIC_ORIGIN=https://EXACT-WORKSPACE-HOST`** and
  preserve public Host at the proxy. Only loopback HTTP is suitable for local
  setup. Forwarded host/scheme headers are not trusted. OAuth callback is
  `${ORGSDK_PUBLIC_ORIGIN}/oauth/callback`. SMTP and plugin catalogue settings
  retain the README / `.env.example` contract. Supply secrets through the
  deployment's approved mechanism, never the image build context/arguments.
- Use `docker stop --time 15 orgsdk` (Compose retains a 60s grace period). Tini
  reaps orphans and the CLI forwards termination to both process groups. Upgrade
  only after preserving SQLite, its key and executor files. Database migrations
  run on startup; downgrading an image does not reverse them. Test a restore in a
  different empty installation before changing a real service.

## Optional Docker-isolated executor

The retained `runner` Compose profile is **not** required for the default mode.
It grants its separate supervisor Docker-socket authority and requires explicit
operator review, a shared private bootstrap token and matching executor storage/
network settings. Disable the app's automatic manager when selecting it:

```sh
APP_COMMAND=server docker compose --profile runner up --build -d --wait
```

Set `LOCAL_EXECUTOR_BOOTSTRAP_TOKEN` privately in both services first. Do not run
this profile with the default `start` command: they are alternative manager
models, not two runners to start together. Existing runner-profile installations
must set `APP_COMMAND=server` before using this revised app image. The app and
Hermes never need the supervisor's socket. See [executor modes](../runtime/README.md).

## Verification and release gates

`npm run test:cli` includes source recipe/Compose regression assertions.
`npm run build:npm`, `npm pack --ignore-scripts`, and
`npm run test:distribution -- ./orgsdk-cli-0.1.0.tgz` exercise the actual npm
artifact with Bun absent from the application PATH. These do not establish a
successful Docker image build.

`npm run test:container -- IMAGE` requires a reachable engine and fails rather
than skipping when unavailable. It creates random disposable container/volume
names and a loopback ephemeral port, then verifies non-root/socket-free runtime,
health/UI/Monaco, owner setup/login, anonymous denial, actual code execution,
validation, saved action tests/execution, graceful stop, replacement-container
project-file persistence and unchanged key. It removes only its own resources.
Container acceptance does not establish backup/restore, arbitrary interruption
recovery, external plugins/providers, scoped-client revocation or stack adoption;
those retain separate qualification gates.

The existing `Checks` workflow and manual npm release procedure remain separate:
there was no automatic npm publication workflow to extend. New
`.github/workflows/container.yml` builds and exercises images on PRs/maintainer
branches without publication. Its optional publish job requires **all** of:
manual dispatch with `publish=true`, selected `main`, matching full `source_sha`,
repository variable **`ORGSDK_CONTAINER_PUBLICATION_ENABLED=true`**, successful
container acceptance and the **`container-release` environment**. A maintainer
must configure that environment with required reviewers and main-only deployment
rules before enabling the variable; this change does not configure GitHub or
grant publication authority. Consider requiring the container check in branch
protection separately. Do not run a publish dispatch without release approval.

The publish job downloads the exact tested `docker save` artifact, loads it
without rebuilding, pushes only `ghcr.io/orgsdk/orgsdk:sha-FULLSHA`, pulls it back
and records its registry digest. It does not update `latest`, publish npm, deploy
or change package visibility. Registry ownership, package access/visibility,
protected-environment configuration, source approval and release digest readback
remain operator gates. Consumers pin the approved digest after acceptance.
