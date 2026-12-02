import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { release } from "../tests/plugin-library-fixture";
import { actionTools } from "./action-tools";
import { inspectAction, testAction } from "./actions";
import { packageTools } from "./package-tools";
import { loadHeadlessRuntime } from "./runtime";

const tools = [...actionTools, ...packageTools];
function call(name: string, project: string, args: unknown): Promise<unknown> {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) {
    throw new Error("Unknown tool: " + name);
  }
  return tool.call(project, args);
}

test("promote observed source, revise its tests and replay either pinned version in the connected project", async () => {
  const root = await mkdtemp(join(tmpdir(), "orgsdk-promote-"));
  const other = await mkdtemp(join(tmpdir(), "orgsdk-other-"));
  const runtime = await loadHeadlessRuntime();
  const observedSource =
    "const {name} = defineParams(z.object({name: z.string()})); return name.trim();";
  const expectedCase = {
    name: "trims the label",
    inputs: { name: "  Alpha " },
    expected: "Alpha",
  };
  const definition = {
    name: "format-label",
    description: "Format a project label",
    input_schema: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
    output_schema: { type: "string" },
    cases: [expectedCase],
  };
  const sessionName = "format";
  await runtime.openSession(root, sessionName);
  try {
    const run = await runtime.executeCode(root, {
      session: sessionName,
      source: observedSource,
      inputs: { name: " Private example " },
    });
    const id = z.uuid().parse(run.cell.runId);
    await rejects(
      call("promote_run", other, { id, ...definition }),
      /Run not found/i,
    );
    const saved = await call("promote_run", root, { id, ...definition });
    expect(saved).toMatchObject({
      reference: "format-label@1",
      tests: { passed: true },
    });
    const first = await inspectAction(root, "format-label@1");
    expect(first).toMatchObject({
      source: observedSource,
      promotion: { run_id: id, source_digest: run.cell.sourceDigest },
    });
    expect(JSON.stringify(first)).not.toContain("Private example");
    const args = { action: "format-label", version: 1 };
    await rejects(
      call("save_tests", root, {
        ...args,
        cases: [{ ...expectedCase, expected: "wrong" }],
      }),
      /not saved/,
    );
    expect(
      await call("save_tests", root, {
        ...args,
        cases: [
          expectedCase,
          { name: "handles empty input", inputs: { name: "  " }, expected: "" },
        ],
      }),
    ).toMatchObject({ reference: "format-label@2", tests: { passed: true } });
    expect(await call("get_tests", root, args)).toMatchObject({
      cases: [expect.objectContaining({ name: expectedCase.name })],
    });
    expect(await testAction(root, "format-label@2")).toMatchObject({
      passed: true,
    });
    const cell_id = crypto.randomUUID();
    const invocation = {
      ...args,
      session_id: sessionName,
      cell_id,
      expected_sequence: 1,
      inputs: { name: " Beta " },
    };
    const replay = await call("run_action_in_session", root, invocation);
    expect(replay).toMatchObject({
      passed: true,
      result: "Beta",
      reference: "format-label@1",
    });
    expect(await call("run_action_in_session", root, invocation)).toMatchObject(
      { id: z.object({ id: z.uuid() }).parse(replay).id },
    );
    await rejects(
      call("run_action_in_session", root, { ...invocation, version: 2 }),
      /different payload/,
    );
    expect(await call("list_actions", other, {})).toEqual([]);
    expect(
      await call("run_action", root, {
        ...args,
        version: 2,
        inputs: { name: " Gamma " },
      }),
    ).toMatchObject({
      reference: "format-label@2",
      passed: true,
      result: "Gamma",
    });
  } finally {
    await runtime.closeSession(root, sessionName);
    await Promise.all(
      [root, other].map((path) => rm(path, { recursive: true, force: true })),
    );
  }
}, 120_000);

test("package tools keep exact local documentation and reject promotion across package revisions", async () => {
  const project = await mkdtemp(join(tmpdir(), "orgsdk-package-tools-"));
  const previousCatalog = process.env.PLUGIN_CATALOG_PATH;
  try {
    const runtime = await loadHeadlessRuntime();
    const run = await runtime.executeCode(project, { source: "return 1;" });
    const catalog = join(project, "catalog.json");
    process.env.PLUGIN_CATALOG_PATH = catalog;
    await writeFile(catalog, JSON.stringify([release]));
    const selected = { slug: release.slug, version: release.version };
    await call("select_package", project, selected);
    expect(await call("get_package_updates", project, {})).toMatchObject([
      { selected_version: release.version, update_available: false },
    ]);
    await rm(catalog);
    expect(await call("get_package_docs", project, selected)).toMatchObject({
      digest: release.digest,
      documentation: release.documentation,
    });
    await rejects(
      call("promote_run", project, {
        id: run.cell.runId,
        name: "one",
        description: "Return one",
        input_schema: { type: "object" },
        output_schema: { type: "number" },
        cases: [{ name: "one", inputs: {}, expected: 1 }],
      }),
      /pins have changed/,
    );
  } finally {
    if (previousCatalog === undefined) {
      delete process.env.PLUGIN_CATALOG_PATH;
    } else {
      process.env.PLUGIN_CATALOG_PATH = previousCatalog;
    }
    await rm(project, { recursive: true, force: true });
  }
}, 60_000);
