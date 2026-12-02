import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const exec = promisify(execFile);

// Use a private test catalogue and seed the content-addressed cache so the
// release gate exercises verification and named dispatch without a live feed.
export async function verifyLocalPackage(
  cli: string,
  directory: string,
  baseEnv: Record<string, string>,
) {
  const project = join(directory, "plugin-project");
  const state = join(directory, "plugin-state");
  const catalog = join(directory, "fixture-catalog.json");
  const env = {
    ...baseEnv,
    XDG_STATE_HOME: state,
    PLUGIN_CATALOG_PATH: catalog,
  };
  await mkdir(project);
  const source =
    'export const safeFunctions = [{name:"label", handler:({value}) => value.trim()}];';
  const digest = createHash("sha256").update(source).digest("hex");
  const release = {
    slug: "fixture",
    version: "1.0.0",
    distribution: "external",
    contract_version: 1,
    digest,
    package_url: "https://fixture.invalid/fixture.mjs",
    display_name: "Fixture",
    description: "Format a label.",
    category: "test",
    documentation: "Pass a value to label.",
    auth: { type: "none" },
    marketplace: {},
    configuration_schema: {},
    tools: [
      {
        name: "label",
        parameters: [{ name: "value", type: "string" }],
        returnType: "string",
      },
    ],
  };
  await writeFile(catalog, JSON.stringify([release]));
  const run = async (...args: string[]): Promise<unknown> => {
    const reply = await exec(process.execPath, [cli, ...args], {
      cwd: project,
      env,
      timeout: 60_000,
    });
    return JSON.parse(reply.stdout);
  };
  await run("package", "use", release.slug, release.version);
  z.object({
    digest: z.literal(digest),
    documentation: z.literal(release.documentation),
  }).parse(await run("package", "docs", "fixture"));
  await run("session", "open", "packages");
  try {
    const machines = join(state, "orgsdk", "project-local");
    const [machine] = await readdir(machines);
    assert(machine);
    const cache = join(machines, machine, "runner/plugins/fixture", digest);
    await mkdir(cache, { recursive: true });
    const module = join(cache, "plugin.mjs");
    await writeFile(module, source);
    await writeFile(
      join(project, "example.ts"),
      'return await fixture.label({value: "  release  "});',
    );
    const args = ["run", "--session", "packages", "--file", "example.ts"];
    z.object({
      passed: z.literal(true),
      cell: z.object({ result: z.literal("release") }),
    }).parse(await run(...args));
    await writeFile(module, source + " ");
    await assert.rejects(run(...args));
  } finally {
    await run("session", "close", "packages");
  }
  console.log(
    "The installed plugin worker used the selected version and rejected altered cached bytes.",
  );
}
