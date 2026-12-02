# Build and verify the project CLI

To use the released package on a Linux host with Node.js 22.22.0 or newer, start with the [project guide](headless.md). The CLI runs TypeScript, persists named sessions, verifies external packages and replays tested actions. Its local worker runs trusted code with the OS user's privileges.

## Build and pack

Start in a clean checkout of the release source. Use Linux, npm and Node.js 22.22.0 or newer. Use Bun 1.4 for the contributor checks. The root npm lockfile supplies the headless build. The release can be built without installing frontend dependencies, generating database migrations, creating an account or registering a runner.

```sh
# Install the locked development dependencies for the CLI.
npm run setup

# Check the headless source and build the CLI and local execution worker.
npm run check
npm run build

# Pack the completed build and inspect its actual contents.
archive=$(npm pack --ignore-scripts --silent)
tar -tzf "$archive"

# Install that exact archive in a disposable directory and run the distribution checks.
npm run test:distribution -- "./$archive"
```

Plain `npm pack` runs the same npm build through `prepack`. The CLI archive includes the launcher, local runtime, package documentation, license and generated notices. The [independent executor package](../runtime/README.md) follows its own build. It is unnecessary for project CLI or stdio use.

## What the installed CLI uses

The launcher and worker bundles import five external packages at runtime. Installation therefore retains each npm package's own license and notices. The tarball also carries the OrgSDK license, the worker's origin and modification record, and generated third-party notices.

| Dependency | Why a local run uses it |
| --- | --- |
| `typescript` | Type-checks and transpiles submitted TypeScript, constructs SDK declarations and produces diagnostics when a session cell or action fails validation. |
| `@modelcontextprotocol/server` | Registers project tools, negotiates MCP and serves them on stdio. Its `@modelcontextprotocol/core` dependency supplies the shared protocol schemas. The client library is used in contributor verification. |
| `zod` | Parses command and tool arguments, project pins, session messages and saved action records. Project code also uses it to declare typed inputs with `defineParams`. |
| `ajv` | Validates JSON Schema contracts for action inputs and outputs. Its dependencies implement schema traversal, URI resolution, generated validator loading and value equality. |
| `pino` | The isolated worker's retained execution engine uses this logger for diagnostics on stderr. Its transitive packages provide log serialization, redaction, transports and buffered writes. |

The independent executor retains its own dependency tree. Its registration, supervisor and packager are outside the CLI archive. Only project-local worker entry points and their shared modules ship with the CLI. esbuild and the MCP client remain development dependencies of the CLI.

## Verification

From a clean Linux host use `npm run test:distribution -- @orgsdk/cli@VERSION`, replacing `VERSION` with the published version, to exercise the registry artifact. Check that bare `orgsdk` gives the first step and exits, that stdio and CLI find the same project, and that a named session can save and replay a tested action. A session stays available between harness connections until explicitly closed. Finishing the check must release its workers and leave no platform TCP listener.

The separately distributed executor has a matching release number. Install the runtime lockfile with `npm --prefix runtime ci`, build with `npm --prefix runtime run build`, then pack from `runtime/` with `npm pack --ignore-scripts`. Test its exact archive using `npm --prefix runtime run smoke:node -- /absolute/path/to/executor.tgz`. Test from the registry using `npm --prefix runtime run smoke:node -- @orgsdk/executor@VERSION`.

<a name="lifecycle-and-recovery"></a>
<a name="installation-updates-from-studio"></a>

For existing server installations, keep their selected executable, release and storage. [2.10.0 operation, backups and moving eligible actions](installation-2.10.md)

## Release procedure

Complete the [develop-to-main release workflow](release-workflow.md) and allow the push checks on the resulting main commit to finish. Package both public artifacts, run the distribution tests against those exact tarballs, then attach them to a **draft** GitHub release with its `vMAJOR.MINOR.PATCH` tag on that commit. Include `release-artifacts.json` with the version, full source commit, and each package’s filename and SHA512 npm integrity as in the [0.2.0 release](https://github.com/OrgSDK/OrgSDK/releases/tag/v0.2.0).

Publishing the stable GitHub release starts [Publish released npm packages](../.github/workflows/publish-npm.yml). It checks the tag, successful main CI, package identities and digests, tests both tarballs, then publishes those same files as `latest` using npm trusted publishing. A final job installs both packages from the public registry and runs their acceptance tests. A matching published version is safe to retry. A mismatched digest or an attempt to move an existing latest version backwards fails.

For each package, configure the GitHub Actions trusted publisher in [CLI settings](https://www.npmjs.com/package/@orgsdk/cli/access) and [executor settings](https://www.npmjs.com/package/@orgsdk/executor/access). Use owner `OrgSDK`, repository `OrgSDK`, workflow `publish-npm.yml`, no environment, and allow direct `npm publish`. The publishing job uses GitHub-hosted runners and OIDC. See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).

To retry an existing stable release from Actions, select the workflow on `main` and enter the published tag, or run `gh workflow run publish-npm.yml --ref main -f tag=v0.2.0`. When a publisher change merges into protected `develop`, CI also checks the latest published GitHub release to recover a missed publication. It downloads artifacts built for the release commit on main.
