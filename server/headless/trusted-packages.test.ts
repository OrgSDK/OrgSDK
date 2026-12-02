import { test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { release } from "../tests/plugin-library-fixture";
import { packagePinSchema } from "./packages";
import { verifyExecutionPins } from "./trusted-packages";

test("only catalogued executable metadata gets a receipt scoped to the user's selected catalogue", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "orgsdk-trusted-pins-"));
  const project = join(temporary, "project");
  const catalog = join(temporary, "catalog.json");
  const previousCatalog = process.env.PLUGIN_CATALOG_PATH;
  const previousState = process.env.XDG_STATE_HOME;
  try {
    process.env.XDG_STATE_HOME = join(temporary, "private");
    process.env.PLUGIN_CATALOG_PATH = catalog;
    await mkdir(project);
    await writeFile(catalog, JSON.stringify([release]));
    const pin = packagePinSchema.parse(release);
    await verifyExecutionPins(project, [pin]);
    for (const changed of [
      {
        ...pin,
        digest: "a".repeat(64) === pin.digest ? "b".repeat(64) : "a".repeat(64),
      },
      { ...pin, package_url: "https://other.invalid/bundle.mjs" },
      { ...pin, auth: { type: "none" } },
      { ...pin, tools: [{ name: "different" }] },
      { ...pin, configuration_schema: { type: "null" } },
    ]) {
      await rejects(verifyExecutionPins(project, [changed]), /does not match/);
    }
    await rm(catalog);
    await verifyExecutionPins(project, [pin]);
    process.env.PLUGIN_CATALOG_PATH = catalog + ".other";
    await rejects(verifyExecutionPins(project, [pin]), /Cannot read/);
    process.env.PLUGIN_CATALOG_PATH = catalog;
    process.env.XDG_STATE_HOME = join(project, "copied-state");
    await rejects(verifyExecutionPins(project, [pin]), /Cannot read/);
  } finally {
    if (previousCatalog === undefined) {
      delete process.env.PLUGIN_CATALOG_PATH;
    } else {
      process.env.PLUGIN_CATALOG_PATH = previousCatalog;
    }
    if (previousState === undefined) {
      delete process.env.XDG_STATE_HOME;
    } else {
      process.env.XDG_STATE_HOME = previousState;
    }
    await rm(temporary, { recursive: true, force: true });
  }
});
