import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  inspectAction,
  runAction,
  saveAction,
  searchActions,
  testAction,
} from "./actions";

test("a fresh caller can discover, test and execute either version after a repair", async () => {
  const project = await mkdtemp(join(tmpdir(), "orgsdk-actions-project-"));
  const fresh = await mkdtemp(join(tmpdir(), "orgsdk-actions-replay-"));
  const state = await mkdtemp(join(tmpdir(), "orgsdk-actions-state-"));
  const previousState = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = state;
  try {
    const definition = {
      name: "review-label",
      description: "Create a label for a project review",
      source: "label.ts",
      input_schema: {
        type: "object",
        properties: { name: { type: "string" } },
        required: ["name"],
        additionalProperties: false,
      },
      output_schema: { type: "string" },
      cases: [
        {
          name: "labels the named project",
          inputs: { name: "Demo" },
          expected: "Review Demo",
        },
      ],
    };
    const path = join(project, "definition.json");
    await writeFile(path, JSON.stringify(definition));
    await writeFile(
      join(project, "label.ts"),
      'const {name} = defineParams(z.object({name:z.string()})); return "Review " + name;',
    );
    const first = await saveAction(project, path);
    expect(first).toMatchObject({
      reference: "review-label@1",
      tests: { passed: true },
    });

    definition.cases.push({
      name: "trims surrounding spaces",
      inputs: { name: " Second " },
      expected: "Review Second",
    });
    await writeFile(path, JSON.stringify(definition));
    await rejects(saveAction(project, path), /trims surrounding spaces/);
    expect(await searchActions(project, "review label")).toMatchObject([
      { reference: "review-label@1" },
    ]);

    await writeFile(
      join(project, "label.ts"),
      'const {name} = defineParams(z.object({name:z.string()})); return "Review " + name.trim();',
    );
    const repaired = await saveAction(project, path);
    expect(repaired.reference).toBe("review-label@2");
    expect(repaired.digest).not.toBe(first.digest);
    expect((await saveAction(project, path)).reference).toBe(
      repaired.reference,
    );

    await cp(join(project, "orgsdk"), join(fresh, "orgsdk"), {
      recursive: true,
    });
    expect(await searchActions(fresh, "review label")).toMatchObject([
      { reference: repaired.reference },
    ]);
    expect(await testAction(fresh, repaired.reference)).toMatchObject({
      passed: true,
      cases: [{ passed: true }, { passed: true }],
    });
    expect(
      await runAction(fresh, first.reference, { name: " Second " }),
    ).toMatchObject({ passed: true, result: "Review  Second " });
    expect(
      await runAction(fresh, repaired.reference, { name: " Second " }),
    ).toMatchObject({ passed: true, result: "Review Second" });
    await rejects(
      runAction(fresh, repaired.reference, { name: 5 }),
      /action schema/,
    );
    await rejects(inspectAction(project, "../label@1"));
    await rejects(
      inspectAction(project, "review-label"),
      /exact action version/,
    );
    await writeFile(
      join(fresh, "orgsdk", "actions", "review-label", "2", "action.ts"),
      "return 1;",
    );
    await rejects(inspectAction(fresh, repaired.reference), /integrity check/);
  } finally {
    if (previousState === undefined) {
      delete process.env.XDG_STATE_HOME;
    } else {
      process.env.XDG_STATE_HOME = previousState;
    }
    await Promise.all(
      [project, fresh, state].map((directory) =>
        rm(directory, { recursive: true, force: true }),
      ),
    );
  }
}, 120_000);

test("known secret values stop action publication before validation or tests", async () => {
  const project = await mkdtemp(join(tmpdir(), "orgsdk-action-privacy-"));
  const operator = await mkdtemp(join(tmpdir(), "orgsdk-action-operator-"));
  const previous = process.env.ORGSDK_REDACT_FILE;
  try {
    const file = join(operator, "redact.json");
    const value = "synthetic-action-credential";
    await writeFile(file, JSON.stringify([value]), { mode: 0o600 });
    process.env.ORGSDK_REDACT_FILE = file;
    const path = join(project, "definition.json");
    await writeFile(path, JSON.stringify({ name: value }));
    await rejects(
      saveAction(project, path),
      new Error(
        "The submission contains a protected value and cannot be recorded.",
      ),
    );
    expect(await searchActions(project)).toEqual([]);
  } finally {
    if (previous === undefined) {
      delete process.env.ORGSDK_REDACT_FILE;
    } else {
      process.env.ORGSDK_REDACT_FILE = previous;
    }
    await Promise.all(
      [project, operator].map((directory) =>
        rm(directory, { recursive: true, force: true }),
      ),
    );
  }
});
