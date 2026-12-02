# Work with OrgSDK in a project

Run these examples in an empty project directory on Linux with Node.js 22.22.0 or newer and the `@orgsdk/cli` npm package installed. The current directory identifies the project. Each command exits after returning its result. A named session keeps a local worker alive for the next command. These commands work independently of Studio, accounts and the OrgSDK server.

## Connect an agent harness

In OpenCode, save the following `opencode.json` in the repository and open that directory in the harness. The `orgsdk` executable must be on its PATH.

```json
{
  "mcp": {
    "orgsdk": {
      "type": "local",
      "command": ["orgsdk", "mcp", "--stdio"],
      "enabled": true
    }
  }
}
```

Ask the agent to call `list_projects`, confirm the returned root, then call `execute_code` with `{"source":"return 6 * 7;"}`. The cell result should be 42. For a harness launched elsewhere, append `"--project", "/absolute/path/to/repository"` to the command array, replacing the path with your project directory. Each connection works in one project.

Use `orgsdk tool list` to see the same descriptions and input schemas in a shell. For example, `orgsdk tool call execute_code --input '{"source":"return 6 * 7;"}'` calls the same operation. MCP clients should inspect the result of each call. A code failure includes its cell and diagnostic. Invalid arguments produce a protocol error.

Open a named session when later calls need its values. For example, call `open_session` with `{"name":"review"}` and use `review` as the session in the shell commands below. A later harness can reconnect with `read_session` and submit the next cell. Close the session explicitly to release its worker and browser. Disconnecting the harness releases its stdio process.

## Try a review in a session

Suppose a dashboard lists two projects. Keep the names in a session so a second command can check whether the project you want is present. The same mechanism lets separate commands use the same open browser page.

```sh
# Start a review from this project directory.
orgsdk session open review

# Keep the names seen on the dashboard.
printf '%s\n' 'const projects = ["Release review", "Sign-in review"]; return projects;' | orgsdk run --session review

# Check the project requested by the caller in a separate command.
printf '%s\n' 'return projects.includes("Sign-in review");' | orgsdk run --session review

# Inspect the two calls and the result of each.
orgsdk session inspect review

# Release the worker when the review is complete.
orgsdk session close review
```

The second call returns `true` in `cell.result`. A shell-capable harness can also pass a TypeScript file with `orgsdk run --file NAME.ts` or pipe code into `orgsdk run` for a single call. Return the value the caller needs. Use `--input` with a JSON object to supply values separately from the code.

## Save the part worth repeating

A dashboard can list two projects with the same name. An agent that opens a project by name needs to count exact matches before it selects one. The caller can proceed when there is one match or ask for a more specific name when there are several.

Save the following as `count-projects.ts` in the project directory.

```ts
// Read the requested project and the names visible on the dashboard.
const { requested, visible } = defineParams(
  z.object({ requested: z.string(), visible: z.array(z.string()) }),
);

// Count the matches so the caller can decide whether to open the project.
return visible.filter((name) => name === requested).length;
```

Save the following as `count-projects.json` beside the source. It tells callers what to supply, defines the result and tests a unique name, a missing name and a duplicate. The source path is relative to this definition file.

```json
{
  "name": "count-projects",
  "description": "Count exact matches for a requested project among the visible project names.",
  "source": "count-projects.ts",
  "input_schema": {
    "type": "object",
    "properties": {
      "requested": { "type": "string" },
      "visible": { "type": "array", "items": { "type": "string" } }
    },
    "required": ["requested", "visible"],
    "additionalProperties": false
  },
  "output_schema": { "type": "integer", "minimum": 0 },
  "cases": [
    { "name": "one match", "inputs": { "requested": "Demo", "visible": ["Demo", "Billing"] }, "expected": 1 },
    { "name": "missing", "inputs": { "requested": "Demo", "visible": ["Billing"] }, "expected": 0 },
    { "name": "ambiguous", "inputs": { "requested": "Demo", "visible": ["Demo", "Demo"] }, "expected": 2 }
  ]
}
```

Run the following in the project directory. The first save returns `count-projects@1` and the test results. The last command returns `1` in `result`. Replace the values in `--input` to run the same operation on another dashboard.

```sh
# Check the source and run its three isolated cases before saving a version.
orgsdk action save count-projects.json

# Find the operation by purpose and read exactly what this version does.
orgsdk action search "exact matches"
orgsdk action inspect count-projects@1

# Confirm the tests from the saved version and use it with new names.
orgsdk action test count-projects@1
orgsdk action run count-projects@1 --input '{"requested":"Release review","visible":["Sign-in review","Release review"]}'
```

Pass the returned value to another command or action through its documented input. Each saved version carries its own source, test cases, input and output schemas, and package pins. A repeat save with identical content returns the existing version. Edit the source or definition, add a regression case and save again to create the next version. Either version remains callable by its exact reference.

## Find a browser package

Discovery searches the same published catalogue as Studio. The following example selects Playwright Local 0.4.0. Use the exact version you intend to run.

```sh
# Find packages for the job and read the selected release before using it.
orgsdk package search "browser smoke test"
orgsdk package docs playwright-local 0.4.0

# Keep that version in the project and read its packaged guide and function types.
orgsdk package use playwright-local 0.4.0
orgsdk package docs playwright-local

# Check which newer releases the publisher has listed.
orgsdk package updates playwright-local
```

The pin includes a SHA-256 digest, download URL, documentation and tool declarations. Reading the selected version works offline. Discovery, inspecting an unselected release and checking updates require the configured catalogue. An update check reports releases published since the pin, in catalogue order. Publishers can supply text in `release_notes` and a public HTTPS link in `release_notes_url` on each release record. Missing notes appear as `null`. Select a new version explicitly with `package use`. The runtime verifies the bundle digest when loading the package.

For Playwright Local, start the target application separately and use its reachable URL. The package guide gives the Chromium installation command, supported host requirements and named function examples. The first installation needs network access and disk space. Call `playwrightLocal.openPage({})`, then `navigate`, `snapshot` and other documented methods in the same named session. The page remains available after a failed selector check. Inspect the session and the page, try a corrected selector in a later invocation, and capture the current viewport with `playwrightLocal.screenshot({})`. This returns base64 image data. Decode it to an image and open the image to verify what the maintainer will see.

## Replay and diagnose

Action definitions may set `execution.mode` to `standalone`, `session-only`, or `either` (the default). Use `session-only` when an action needs a live page supplied by its caller. Pass `--session NAME` to `action run` to use that page. A live session uses the package pins in effect when it opened. To replay an earlier version after changing the project pins, use `orgsdk session open NAME --action NAME@VERSION` with the desired session name and action reference. The new session loads the packages saved with that action. Test cases for package calls can provide `mocks` containing the namespaced tool, argument list and either a result or an error. Isolated tests check the code against those fixtures. A live replay checks the actual package and target app.

Successful commands write JSON to standard output. For code and action execution, read `passed`, `cell.status`, `cell.result`, and the returned events. On failure, inspect `cell.error` and `cell.diagnostics` when present. `orgsdk session inspect NAME` returns the recorded source, inputs and events, including the latest calls after a closed or lost session. Command errors are reported on standard error. Exit status 0 means success, 1 means the operation failed, and 2 means invalid command syntax. Use `orgsdk action --help` or the corresponding group name for available commands.

## Files to carry to another caller

Commit the intended source and definitions together with `orgsdk/packages/` and `orgsdk/actions/` to reproduce a project. The latter holds each saved version's `action.ts` and `action.json`. Copying these directories lets a second shell harness search, inspect, test and run the pinned version. A fresh machine needs access to download any uncached package or browser binary and must meet its documented prerequisites.

New projects keep exploratory files in `orgsdk/.local/workspace/`, session journals in `orgsdk/.local/history/` and session-name pointers alongside them. OrgSDK creates a Git ignore rule inside the private directory. Existing projects with a `workspace/` directory continue to use it for file operations. Review its contents before committing. A fresh clone carries the files you chose to commit. To move retained history, close active sessions and move the whole project including hidden files, preserving private file permissions. Use `list_runs`, `get_run` and `read_session` to reopen the evidence.

Local workers execute trusted project code and packages with the user's host privileges. A harness with shell access has the access of its OS account. For trials with independent agents, run the harness, its shell and its MCP process inside a disposable environment with only the trial project, dedicated browser identity and required dependencies accessible.

For a site login, use the browser package's named private profile and sign in interactively with a dedicated account. The runner keeps browser state and verified downloads in per-user storage outside Git. Prepare the identity separately on a fresh clone or machine. Never put passwords, tokens or cookie values in submitted source, inputs, returned results or screenshots. Journals retain caller-supplied code and inputs. Credential-backed plugins, remote OAuth connections and shell approvals use the server-backed installation.

For known sensitive values, point the launching process's `ORGSDK_REDACT_FILE` at an absolute path to a private JSON file outside the project. Its contents are an array of literal strings (up to 64), with mode 0600. Keep the file and its path free of symlinks. Set it before opening a session. OrgSDK rejects submitted code, inputs and action definitions containing these values, and masks literal matches in recorded session output. This guard matches the supplied strings. Use private browser sign-in for credentials.

Before execution, OrgSDK matches executable pins against the configured catalogue and verifies the bundle digest. Package verification receipts belong to the user and remain outside the checkout. A fresh machine needs the catalogue, bundles and any browser prerequisites. A shared repository cannot grant approval or supply a trusted verification receipt.

## Transition from an existing installation

A 2.9 headless project already owns `orgsdk/actions/` and `orgsdk/packages/`. Keep them in place. Close live sessions with the CLI that opened them before upgrading. For older journals, use 2.9 at the original project path, or explicitly copy selected, closed journal JSON files and their session-name `.latest` pointers from `$XDG_STATE_HOME/orgsdk/headless/<sha256-of-absolute-project-path>/` into the corresponding history and pointer locations described above. The default state home is `~/.local/state`. Preserve owner-only permissions and inspect the destination before copying. Browser sign-in, leases and sockets belong to the original execution environment.

In a server-backed installation the SQLite database holds accounts, grants, action versions, test suites, runs, schedules and encrypted credentials. The installation owns its encryption key. Its executor has separate project folders. To bring an action into a repository, inspect its exact version, copy the reviewed TypeScript and schemas, select matching published packages, and supply representative tests. Save it with the project CLI and verify the result in a disposable session. Local references and digests are assigned by the project. Promoted actions include the observed run ID and source digest. Use the project-local MCP release or newer to read versions with this provenance. Keep the installation and its backup for existing callers, audits and server-only functions.

### Existing workspace MCP tools

| Workspace tools | Behavior on stdio |
| --- | --- |
| `list_projects`, `get_project_sdk` | Inspect this connection's project and its selected functions and declarations. The project identifier is its resolved path. |
| `search_plugin_library`, `list_plugins`, `list_project_plugins` | Search the published library or inspect this project's pins and requirements. Use `get_package_docs` for one version, `select_package` to pin it and `get_package_updates` to inspect changes. |
| `execute_code`, `validate_code` | Execute or type-check a fresh TypeScript cell with the project SDK. Validation accepts optional inline input and output JSON Schemas and checks their syntax. Execution and saved action tests check runtime values. Local calls return their result directly. |
| `open_session`, `execute_cell`, `read_session`, `close_session` | Use a session name or returned identifier. Separate named sessions may coexist. A cell ID and expected sequence protect retried appends. |
| `get_run`, `get_run_events`, `cancel_run` | Use the returned run ID to inspect status, inputs, `output.result`, cell diagnostics and event sequences. Cancellation interrupts an active named or one-off cell and ends its execution generation. `list_runs` finds recorded IDs. |
| `list_actions`, `get_action`, `run_action`, `run_action_in_session` | Discover local actions by purpose and replay an exact name and numeric version using its pinned requirements. |
| `promote_run`, `save_action` | Promote observed code or submit source, schemas and explicit test cases. Saving validates and tests before publishing a project version. |
| `save_tests`, `get_tests`, `run_tests` | Tests belong to each saved action version. Changing the cases publishes a tested version. Local test execution returns its result directly. |
| `configure_plugin` | The installation manages configuration revisions, encrypted credentials and disconnection. Use `select_package` locally to pin a package. Credential and approval requirements continue to apply. |
| `list_approvals`, `list_documents` | These read the installation's human approvals and workspace documents. Connect to that installation for those records. |
| `submit_feedback` | The installation sends an explicitly authorized report to the maintainer inbox. Use its scoped token for this operation. |

Server MCP clients can keep their installation URL, bearer token, scopes, workspace IDs, queued run polling and supported idempotency keys. When changing a client to stdio, refresh its tool schemas and adapt it to synchronous results, action names and version numbers, run IDs returned in receipts and the local session lifecycle.

For retriable calls, supply the same optional `idempotency_key` and arguments through either interface. A completed request returns its original result. Keys are project-wide across tools. Concurrent or interrupted requests reserve their keys before any effect. If a request has no completed receipt, inspect the project history before submitting a new key. The ignored `orgsdk/.local/requests/` directory stores private key hashes, references to session and run journals, and the results of keyed validation and isolated tests. Moving retained history carries these receipts too. A repeated call without a key can run again.
