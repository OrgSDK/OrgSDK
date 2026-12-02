#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import process from "node:process";

const help = `Use OrgSDK in your project

Open your repository in your agent harness. Configure its stdio MCP server
with command "orgsdk" and arguments ["mcp", "--stdio"]. If your harness
launches elsewhere, append "--project", "/absolute/path/to/your/repository".

Ask your agent to call list_projects. Its root should match this repository.
From this directory you can check the same result with:
  orgsdk tool call list_projects

Commands:
  mcp --stdio               Connect a harness to this repository
  tool list|call            Inspect or call its project tools
  package                   Discover packages, pin versions and read their docs
  run                       Execute TypeScript once or in a named session
  session                   Open, inspect or close a persistent session
  action                    Save, test, find or run a versioned action

Use orgsdk COMMAND --help for arguments, or orgsdk --version for the version.
Project code runs with your Linux user's privileges. Use trusted code and clients.`;

const previousCommands = new Set([
  "start",
  "server",
  "executor",
  "migrate",
  "healthcheck",
  "backup",
  "restore",
  "reset-password",
  "--data",
  "--port",
  "--host",
  "--mode",
]);
const transition =
  "https://github.com/OrgSDK/OrgSDK/blob/main/docs/installation-2.10.md";

async function main(args) {
  const [command] = args;
  if (
    !args.length ||
    (args.length === 1 && ["--help", "-h"].includes(command))
  ) {
    console.log(help);
    return 0;
  }
  if (args.length === 1 && ["--version", "-v"].includes(command)) {
    const manifest = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8"),
    );
    console.log(manifest.version);
    return 0;
  }
  if (previousCommands.has(command)) {
    console.error(
      `For installation commands, use your existing release. See the OrgSDK 2.10 installation and transition guide: ${transition}`,
    );
    return 2;
  }
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (
    major < 22 ||
    (major === 22 && minor < 22) ||
    process.platform !== "linux"
  ) {
    throw new Error("OrgSDK requires Linux and Node.js 22.22.0 or newer.");
  }
  if (command === "mcp" || command === "tool") {
    const { projectCli } = await import("../dist/launcher/project-cli.js");
    return projectCli(args);
  }
  if (["package", "run", "session", "action"].includes(command)) {
    const { headless } = await import("../dist/launcher/headless.js");
    return headless(args);
  }
  console.error(`Unknown command: ${command}. Use orgsdk --help.`);
  return 2;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "OrgSDK command failed.",
  );
  process.exitCode = 1;
}
