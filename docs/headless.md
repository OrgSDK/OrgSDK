# Work with OrgSDK in a project

Use a Linux computer with Node.js 22.22.0 or newer, npm and Git. For the walkthrough, open an empty Git repository with a writable working directory. Use a Git identity you can commit with. If this computer also runs an OrgSDK server, use the [installation transition](installation-2.10.md) to choose separate command paths.

```sh
# Install the project CLI for your shell and your agent.
npm install -g @orgsdk/cli

# Check the directory where OrgSDK will keep your work.
orgsdk tool call list_projects
```

The project root in the response should match your repository. Running bare `orgsdk` prints the first steps and exits.

## Connect an agent harness

Save the following as `opencode.json` in this repository. To keep an existing OpenCode configuration, add the `orgsdk` entry under its `mcp` key. OpenCode must be able to find the `orgsdk` executable on its PATH.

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

Open the repository in OpenCode. Ask the agent to call OrgSDK's `list_projects`, confirm the returned root, then call `execute_code` with `{"source":"return 6 * 7;"}`. Look for the value **42** in `cell.result`. If you launch the harness outside your project, append `"--project", "/absolute/path/to/repository"` to the command array, replacing the path with your project's directory.

For a different stdio harness, set its executable to `orgsdk` and its arguments to `mcp`, `--stdio`. Each connection serves one project. The CLI uses the same tools, schemas and project files. Inspect those schemas with `orgsdk tool list` or call a tool directly with `orgsdk tool call NAME --input JSON`.

## Save the part worth repeating

Suppose you ask an agent to open “Demo” on a dashboard. If two rows have that name, counting matches lets the agent ask you which one to open. You can try the decision with sample names in a repository, without a browser or a connected account.

Ask the agent to open an OrgSDK session named `review` with `open_session`. Have it call `execute_cell` in that session with the TypeScript below and inputs `{"requested":"Demo","visible":["Demo","Billing"]}`. Look for `cell.result` equal to **1** and keep the returned run `id`.

```ts
// Read the requested project and the names visible on the dashboard.
const { requested, visible } = defineParams(
  z.object({ requested: z.string(), visible: z.array(z.string()) }),
);

// Count the matches so the caller knows when it needs a more specific name.
return visible.filter((name) => name === requested).length;
```

Paste the following request into the same harness. The agent can use the run ID from the preceding tool response.

> Call read_session for review and show me the observed source and result. Promote that successful cell using promote_run and its returned run ID. Name it count-projects and describe it as “Count exact matches for a requested project among the visible project names.” Use the recorded source. The input object requires requested (string) and visible (array of strings). The output is a nonnegative integer. Test Demo against [Billing] for 0, [Demo, Billing] for 1, and [Demo, Demo] for 2. Show me the saved reference and test results.

In a fresh project the receipt should say `count-projects@1` with passing tests. Now give the agent a new list.

> Search for “exact matches” using list_actions and inspect count-projects version 1 using get_action. Run that exact version using run_action with requested set to Demo and visible set to [Demo, Demo]. Tell me whether you can choose one row. Close the review session with close_session.

The second run returns **2**. The caller can ask you which row you meant, using the same reviewed comparison that produced **1** on the first list. Closing the named session releases its worker. When you're done, close the harness.

## Replay it from a clone

In the original repository, review the saved source and tests before committing them. The example has no external packages. When your own action selects packages, include its pins under `orgsdk/packages/` too. Choose an unused sibling directory for the clone.

```sh
# See exactly which source and tests your agent saved.
orgsdk action inspect count-projects@1

# Include the harness configuration and this action in the repository.
git add opencode.json orgsdk/actions/count-projects
git commit -m "Keep the tested project-name check"

# Open a fresh copy that has no history from the first agent's session.
git clone . ../orgsdk-replay
cd ../orgsdk-replay

# Discover the saved check, run its tests and replay it with another list.
orgsdk action search "exact matches"
orgsdk action test count-projects@1
orgsdk action run count-projects@1 --input '{"requested":"Billing","visible":["Demo"]}'
```

The test result reports `passed: true`. The replay returns **0** in `result`, so the caller knows the requested name is missing. No live session is required for this action.

<a name="try-a-review-in-a-session"></a>

## Try a correction in a session

To diagnose a later failure, open a named session with the action's pins, run the exact version with the failing inputs and read its diagnostics and events. Submit a corrected cell in that session, check the result and promote the successful run under the same action name with a regression case. If the source or tests change OrgSDK assigns a new version. Existing callers can still request the previous version.

```sh
# Open a session with exactly the packages used by the saved action.
orgsdk session open repair --action count-projects@1

# Replay an input in that session and inspect the recorded cell.
orgsdk action run count-projects@1 --session repair --input '{"requested":"Demo","visible":["Demo"]}'
orgsdk session inspect repair

# Release the worker when you have finished inspecting or testing a correction.
orgsdk session close repair
```

## Author the same action from files

You can also use the shell to create the action from source and test files. To follow this alternative example, use a separate project directory.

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

Discovery searches the published plugin catalogue. The following example selects Playwright Local 0.4.0. Use the exact version you intend to run.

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

For a site login, use the browser package's named private profile and sign in interactively with a dedicated account. The runner keeps browser state and verified downloads in per-user storage outside Git. Prepare the identity separately on a fresh clone or machine. Never put passwords, tokens or cookie values in submitted source, inputs, returned results or screenshots. Journals retain caller-supplied code and inputs. Project-local calls support credential-free packages. Actions that need server-held credentials, configured connections or human shell approvals require their existing installation. [Installation transition](installation-2.10.md)

For known sensitive values, point the launching process's `ORGSDK_REDACT_FILE` at an absolute path to a private JSON file outside the project. Its contents are an array of literal strings (up to 64), with mode 0600. Keep the file and its path free of symlinks. Set it before opening a session. OrgSDK rejects submitted code, inputs and action definitions containing these values, and masks literal matches in recorded session output. This guard matches the supplied strings. Use private browser sign-in for credentials.

Before execution, OrgSDK matches executable pins against the configured catalogue and verifies the bundle digest. Package verification receipts belong to the user and remain outside the checkout. A fresh machine needs the catalogue, bundles and any browser prerequisites. A shared repository cannot grant approval or supply a trusted verification receipt.

## Retrying a request

For retriable calls, supply the same optional `idempotency_key` and arguments through either interface. A completed request returns its original result. Keys are project-wide across tools. Concurrent or interrupted requests reserve their keys before any effect. If a request has no completed receipt, inspect the project history before submitting a new key. The ignored `orgsdk/.local/requests/` directory stores private key hashes, references to session and run journals, and the results of keyed validation and isolated tests. Moving retained history carries these receipts too. A repeated call without a key can run again.

## Transition from an existing installation

For Studio, HTTP clients, data backups and action transfer, use the [2.10 installation transition](installation-2.10.md).
