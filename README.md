# OrgSDK

OrgSDK lets an agent run TypeScript in a project, inspect what happened and save the steps worth repeating as a tested, versioned action. Another agent can open the same repository and call that version.

## Start in your project

On Linux with Node.js 22.22.0 or newer, open the repository where you want to keep your work.

```sh
# Install the command your shell and agent harness will use.
npm install -g @orgsdk/cli

# Check where OrgSDK will save this project's work.
orgsdk tool call list_projects

# Run a TypeScript cell and inspect the returned result.
printf '%s\n' 'return 6 * 7;' | orgsdk run
```

The first call prints the resolved project directory. The cell returns 42. To use the same tools over MCP, configure your harness to launch `orgsdk mcp --stdio` in this directory. The harness owns the transport process. Named execution sessions remain available between connections. [Harness configuration, tool inventory and migration](docs/headless.md#connect-an-agent-harness)

Use package discovery to find a capability, inspect its exact version and try it in a session. Commit the action source, contract, tests and package pins once you have a repeatable result. [Build a tested action](docs/headless.md#save-the-part-worth-repeating)

## Use an existing installation or set up Studio

For shared workspaces, server-managed credentials, remote runners and approvals, run `orgsdk start`.

Open the installation URL printed at startup and create your workspace and account. The command starts the platform and a separate executor manager. It connects a local runner for each enabled project, so code, validation and action tests can run without a separate registration command. Neither Bun nor Docker is required for this local mode. Code and plugins run with your current user's host privileges; use trusted code and clients. This mode is not an operating-system sandbox.

`orgsdk start --data /path/to/installation --port 8081` selects another installation. Data defaults to `~/.local/share/orgsdk`, outside the npm package: the database and encryption key are in that directory, and executor project folders are under `executor/agents/`. Stopping with Ctrl+C stops the supervised processes. Reinstalling the package does not remove installation data; back up that directory before upgrading.

Use `orgsdk server` to run only the platform, or `orgsdk executor --help` to register and run a separate executor. Independently managed runners can install `@orgsdk/executor` from npm. `orgsdk start --mode docker` uses the existing Docker executor configuration and requires Docker, an executor image and the documented network/storage settings. See [the executor guide](runtime/README.md). Linux is the current supported host because persistent project-file access uses `/proc`; macOS and Windows are not supported.

See [distribution and verification](docs/npm-distribution.md) for pinned installation, upgrades, recovery and release checks.

Open [OrgSDK Studio](https://studio.orgsdk.ai) and choose **Allow local connections**. Studio finds your installation, lets you set up or sign in, and reconnects when you return. After the first download, the browser can reopen Studio while its host is offline. Your installation must be running. See [Studio connections](docs/studio.md) for browser support and remote installations.

Agents can [report product friction and plugin failures](docs/agent-feedback.md) to the private OrgSDK maintainer inbox.

## Browser discovery sessions

OrgSDK workspace access tokens for MCP and tRPC begin with `orgsdk_mcp_`. Send the full value in the `Authorization: Bearer` header. After upgrading the platform, prepend `orgsdk_mcp_` to any unprefixed workspace token saved in a client. Its grants, revocation status and activity history carry over.

Use an external MCP client to iterate on a live browser with persistent TypeScript variables, then validate, test and replay the steps as a versioned action. See the [local browser session guide](docs/browser-sessions.md) for setup, example cells and a reproducible end-to-end check.

## Build and run locally

Install Bun 1.4, Node.js 22.22.0 or newer and npm, then run `npm run setup` and `npm run build`. Start `dist/orgsdk` and open the URL it prints. The executable embeds setup, account and approval pages. Studio delivers the dashboard and Monaco editor. The executable runs without Bun or Node. `HOST`, `PORT`, and `ORGSDK_DATA_DIR` configure listening and storage. The default data directory is `~/.local/share/orgsdk`.

To build the npm package, run `npm run build:npm`, then `npm pack --ignore-scripts`. The tarball includes the platform JavaScript, installation pages, migrations and executor workers. `npm pack` without `--ignore-scripts` builds those assets automatically. Use `npm run test:distribution -- ./orgsdk-cli-VERSION.tgz` to install and verify the actual tarball with temporary data and a Node-only runtime path. Use the version printed by npm pack for `VERSION`. Replace the tarball argument with `@orgsdk/cli@VERSION` to verify the registry release.

Both release builds generate `dist/THIRD_PARTY_NOTICES.txt` from the installed dependencies. It is included in the npm tarball; distribute it alongside `dist/orgsdk` when sharing the standalone executable. The notice text is generated during packaging and is not stored in the source tree or served as frontend assets.

The Drizzle schema is the source of truth. Startup applies pending generated migrations to `orgsdk.sqlite3`, and the executable embeds the migration files. Start the initial installation in an empty data directory. This is a greenfield schema without compatibility with the earlier experimental database.

For development, run `npm run setup` once, then `npm run dev`. This starts the API with reload, Next.js with HMR, and the separate host executor. Open `http://localhost:3000`; development data stays in `.runtime/dev` within this checkout. Ctrl+C stops the managed processes and their workers. See [local development](docs/development.md) for ports, configuration, test groups and cleanup commands.

Run `npm run check` for all source gates, unit and integration tests, and the frontend build. `npm run test:unit` and `npm run test:integration` select disjoint suites; integration files use `.int.test.ts` (or `.int.test.mjs` for existing JavaScript tests). Install Playwright's browser with `bunx playwright install chromium`; browser tests also need OpenSSL for their temporary TLS mailbox.

After `npm run build:npm`, run the same browser suite against either runtime with `ORGSDK_E2E_RUNTIME=node ORGSDK_E2E_ENTRY=dist/server/index.js npm run e2e` or replace `node` with `bun`. The selected runtime runs both the application and its separate execution worker. To test the standalone product, run `ORGSDK_E2E_BINARY=dist/orgsdk npm run e2e` after `npm run build`. All browser modes create disposable installation data and a local mailbox, reject requests to retired `/api` routes, and preserve existing installations.

CI tests Node.js 22.22.0, the latest Node.js 24 patch and Bun 1.4.0 in separate jobs using shared platform, packaged-installation, browser and executor assertions. The full unit suites remain on Bun; the compiled Bun executable has its own regression job. The required `check` job succeeds only when every quality and runtime job succeeds. See [the verification commands and coverage](docs/npm-distribution.md#verification).

## Database development

Edit the Drizzle models in `server/db/schema/`, including foreign keys, indexes,
checks and defaults. Run `bun run db:generate --name <change>` and review the
resulting SQL, snapshots and journal in `server/db/migrations/`. Commit generated
migrations with their schema changes. Do not edit an applied migration or use
schema push. `bun run db:check` verifies the generated history and checks for drift.

Startup applies migrations automatically. To apply them without starting the
server, run `bun run db:migrate` or `dist/orgsdk migrate` with `ORGSDK_DATA_DIR`
set to the intended installation. The migration command refuses to run while a
server owns that data directory. Tests cover fresh installs, forward upgrades,
repeat starts, encrypted data, database constraints and failed-upgrade rollback.

## Containers and executor

`npm run container:start` builds and starts the app using Compose. By default it binds to localhost port 8080 and uses a distinct `orgsdk-bun` project and data volume. Review `compose.yaml` before changing its bindings or project name. The optional `runner` profile builds the separate executor and job images. Configure the same private `LOCAL_EXECUTOR_BOOTSTRAP_TOKEN` for the app and executor before starting that profile. The executor has Docker socket access so it can run isolated jobs; protect the host accordingly.

## Backup and recovery

`npm run container:backup -- /secure/path/backup.sqlite3` creates a verified SQLite snapshot. Back up the matching encryption key from the application data directory and the executor project data separately, with appropriate access controls. A database snapshot alone cannot recover encrypted credentials or project files. Backups preserve the source migration level without upgrading it; restored databases apply pending migrations on their next startup.

`npm run container:restore -- /secure/path/backup.sqlite3` restores only into a Bun data volume without a database. Put the matching `encryption.key` in that volume before running the restore. Test recovery in a separate Compose project and preserve the source backup. Restore into a separate empty data directory.

The source is distributed under [LICENSE](LICENSE). See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidance.

For OAuth, set `ORGSDK_PUBLIC_ORIGIN` to the installation's exact public origin and use the same hostname for workspace setup. HTTPS is required except for loopback HTTP. Invitations require SMTP: configure `SMTP_HOST`, `SMTP_PORT` (default 587), `SMTP_FROM`, and optional paired `SMTP_USER` and `SMTP_PASSWORD`. STARTTLS is required by default; set `SMTP_SECURE=true` for implicit TLS. Keep credentials private. See `.env.example` for names; provide environment variables to your process or Compose deployment through your normal secrets mechanism.

External plugins can declare `xero-oauth` for a bring-your-own Xero confidential web application. Register the exact `${ORGSDK_PUBLIC_ORIGIN}/oauth/callback` redirect URI in Xero and connect through the plugin's browser setup with your client ID and client secret. The pinned plugin release supplies the requested scopes; include `offline_access` for refresh. OrgSDK stores and rotates refresh tokens in the control plane and injects only the access token into execution. This uses Xero's [standard authorization-code flow](https://developer.xero.com/documentation/guides/oauth2/auth-flow/), not its separate PKCE or Custom Connections app types. The external plugin must restrict API calls to its configured, authorized Xero tenant.

For local Xero setup, use `http://localhost` consistently for the workspace, public origin and registered callback; Xero does not accept `http://127.0.0.1` redirect URIs. Other deployments should use the exact registered HTTPS origin.

If local account recovery is needed, an administrator with access to the server can run `orgsdk reset-password EMAIL` and enter the new password at the private interactive prompt.

For an HTTPS reverse proxy, set `ORGSDK_PUBLIC_ORIGIN` to the public HTTPS origin, preserve the public Host header, and keep the backend reachable through that trusted proxy. The application uses the explicit origin for CSRF and Secure cookies; it ignores forwarded scheme and host headers. Health checks and authenticated internal executor routes keep their direct service address.

The prior Django implementation and its management commands are retained in Git history. The Django admin interface is retired; use the application settings and account pages. The frontend uses native tRPC throughout, with input and output types inferred directly from the Bun server router. Application REST compatibility routes and OpenAPI snapshots have been removed.

Remote HTTP MCP servers can also be connected as project plugins. See [Remote MCP connections](docs/remote-mcp.md) for tool review, authentication, execution and compatibility boundaries.
