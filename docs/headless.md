# Build a tested action from the shell

Run these examples in an empty project directory on Linux with Node.js 22.22.0 or newer and the `@orgsdk/cli` npm package installed. The current directory identifies the project. Each command exits after returning its result. A named session keeps a local worker alive for the next command. These commands work independently of Studio, accounts and the OrgSDK server.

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

File operations in code use the project's `workspace/` directory. Session journals and runtime caches live under `$XDG_STATE_HOME/orgsdk/headless/` (by default `~/.local/state/orgsdk/headless/`) and are scoped to the absolute project path. Private local sockets connect CLI invocations to a live session owned by the same OS user. Closing a session releases its live worker and browser. A journal preserves observations, while an interrupted worker's live values and page must be recreated.

The local runtime executes trusted project code and packages with the host user's privileges. Keep credentials and private browser evidence outside version control. Use the server-backed project for credential injection, shell approvals, configured integrations and managed workspace access.

Before first execution, the CLI matches each package's URL, digest and execution metadata against the configured catalogue. It keeps verification receipts in a private per-user state directory. With the receipt and package files already present, the same user can replay offline. A fresh machine needs the catalogue and bundle download. A one-off run returns a session ID that you can pass to `orgsdk session inspect` from the same directory.
