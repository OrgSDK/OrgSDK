# Keep an existing OrgSDK installation on its release

OrgSDK 3 is the project-local CLI. The 2.10.0 release runs Studio-backed installations, HTTP MCP, scheduled jobs, encrypted credentials, account administration and registered executors. An existing installation can keep serving its callers while you try a separate project.

## Keep the installation command pinned

If Studio offers a 3.x installation update, **decline it**. The 2.10.0 updater reads npm's `latest` version across major releases. Keep the installation's exact CLI path or image, matching executor version, service arguments, private environment and data mounts. An existing release that predates 2.10.0 should keep its own version and operating instructions.

To give a service on 2.10.0 its own command path, install the exact package in a **separate tools directory**. These commands print the pinned version and help. They do not start a service. Use the service account's existing installation path when configuring its next planned launch.

```sh
# Keep the 2.10.0 launcher outside your global npm command directory.
npm install --prefix "$HOME/.local/orgsdk-tools/2.10.0" @orgsdk/cli@2.10.0

# Verify which executable and commands the service can use.
"$HOME/.local/orgsdk-tools/2.10.0/node_modules/.bin/orgsdk" --version
"$HOME/.local/orgsdk-tools/2.10.0/node_modules/.bin/orgsdk" --help
```

At the next scheduled service start, the pinned CLI supports `start --data DIRECTORY` with the original host, port and executor settings. Set `ORGSDK_DISABLE_UPDATES=1` in the 2.10.0 launcher's environment to require manual installation updates. For a system service or image, pin the executable or image through that service's own configuration. A running service can continue throughout action transfer. [2.10.0 installation commands and lifecycle](https://github.com/OrgSDK/OrgSDK/blob/v2.10.0/docs/npm-distribution.md#lifecycle-and-recovery) · [2.10.0 executor guide](https://github.com/OrgSDK/OrgSDK/blob/v2.10.0/runtime/README.md)

To try the new project CLI on a host whose global command still belongs to an installation, install it separately as well:

```sh
# Put a project CLI under a different prefix.
npm install --prefix "$HOME/.local/orgsdk-tools/project" @orgsdk/cli@3

# From the repository, print the project root using the new executable.
"$HOME/.local/orgsdk-tools/project/node_modules/.bin/orgsdk" tool call list_projects
```

Use the absolute path to this new `orgsdk` executable as the first element in your harness command array. JSON command arrays do not expand `$HOME` or `~`. Keep the service's executable path and its installation directory separate from the new project's Git directory. [Project configuration and first action](headless.md#connect-an-agent-harness)

## Existing plugin build commands

A project that pins a 2.x CLI for `orgsdk executor package-plugin` can keep that build tool and lockfile. To maintain a plugin independently of the installation CLI, select a tested version of `@orgsdk/executor` as a project development dependency and use its `orgsdk-executor package-plugin` command with the same packaging arguments. Rebuild and check the emitted bundle, manifest, digest and notices before changing a published pin. [Independent executor packager](https://github.com/OrgSDK/OrgSDK/blob/v2.10.0/runtime/README.md#publishing-compatible-plugin-bundles)

## Keep a recoverable installation

Use the **matching installation CLI** for maintenance. The 2.10.0 `backup DESTINATION --data DIRECTORY` command writes a verified SQLite snapshot. Preserve the matching `encryption.key`, executor project files, registration/bootstrap material, configuration and any separately mounted storage with their private permissions. They are needed to restore credentials, project files and runner access. Keep existing backups. Rehearse recovery into a separate empty installation with the same release before any operational cutover. [2.10.0 backup and recovery](https://github.com/OrgSDK/OrgSDK/blob/v2.10.0/README.md#backup-and-recovery)

HTTP clients can keep their existing installation URL, bearer token, scopes, workspace/project IDs, version grants and run polling. Account and credential operations, remote OAuth, human shell approvals, scheduled runs and incoming webhooks use that installation. Changing a client to stdio requires selecting a repository, refreshing its tool schemas and handling local results directly. [2.10.0 Studio](https://github.com/OrgSDK/OrgSDK/blob/v2.10.0/docs/studio.md) · [2.10.0 remote MCP](https://github.com/OrgSDK/OrgSDK/blob/v2.10.0/docs/remote-mcp.md) · [Versioned MCP tool comparison](https://github.com/OrgSDK/OrgSDK/blob/v2.10.0/docs/headless.md#existing-workspace-mcp-tools)

## Bring one eligible action into a repository

1. In the installation, inspect the exact action version and its tests. Record its purpose, source, input/output schemas and expected results. Check each dependency. A pure TypeScript action or a supported credential-free package can be a candidate. An action that needs server-held credentials, grants, remote connections or an approval stays on its installation.
2. In the new project, read the docs for each exact published package version, check its local prerequisites and select the matching release. The project verifies the package against the catalogue and its digest. A catalogue listing or a passing mocked test alone does not prove local execution.
3. Copy the reviewed TypeScript and contract into new project files. Use synthetic inputs for representative success, missing-data and failure cases. Leave private account data, credential values, grants, registration files and session journals in their original protected locations. Follow the [file-based action example](headless.md#author-the-same-action-from-files) for the expected schema and case format.
4. Run `orgsdk action save DEFINITION.json` using the actual filename. Inspect the returned local reference with `orgsdk action inspect NAME@VERSION` and use `orgsdk action test NAME@VERSION`. Run a representative live input with `orgsdk action run NAME@VERSION --input JSON`. For an action that needs an existing page, prepare the browser in a named session and pass `--session NAME`. Compare the observable result with the installation's expected result.
5. Commit reviewed source, tests, saved versions in `orgsdk/actions/` and selected pins in `orgsdk/packages/`. Replay the exact version from a fresh clone before moving a caller. The project assigns its own action references and digests. Keep the old version and its run history available to existing callers. [Clone verification](headless.md#replay-it-from-a-clone)

The project CLI reads repository files. Restoring the installation database over a project, transferring an account token to stdio, or copying encrypted credentials into Git cannot create a project-local action.

## Existing project-local users

Projects made with the 2.9 or 2.10 CLI already have local action versions and package pins. Close live sessions with the CLI that opened them before switching versions. Retain `orgsdk/actions/` and `orgsdk/packages/` in place. 2.10 stores private journals under `orgsdk/.local/`. In 2.9, journals lived in a per-project state directory keyed by absolute path. Use the versioned procedure if you need to retain that history. [2.9–2.10 journal transition](https://github.com/OrgSDK/OrgSDK/blob/v2.10.0/docs/headless.md#transition-from-an-existing-installation)
