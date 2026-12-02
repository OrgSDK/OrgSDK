import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  publishVersion,
  readVersion,
  type ActionContent,
} from "./actions-store";

test("concurrent saves publish whole immutable versions and identical retries converge", async () => {
  const project = await mkdtemp(join(tmpdir(), "orgsdk-action-race-"));
  try {
    const draft: ActionContent = {
      format: 1,
      name: "project-label",
      description: "Return a project label",
      input_schema: { type: "object" },
      output_schema: { type: "number" },
      packages: [],
      source: "return 1;",
      execution: { mode: "either", requires: [], provides: [] },
      cases: [{ name: "one", inputs: {}, expected: 1 }],
    };
    const same = await Promise.all(
      Array.from({ length: 4 }, () => publishVersion(project, draft)),
    );
    expect(new Set(same.map((saved) => saved.reference))).toEqual(
      new Set(["project-label@1"]),
    );
    const edits = [2, 3, 4].map((value) => ({
      ...draft,
      source: `return ${value};`,
      cases: [{ name: "changed", inputs: {}, expected: value }],
    }));
    const saved = await Promise.all(
      edits.map((edit) => publishVersion(project, edit)),
    );
    expect(new Set(saved.map((result) => result.reference))).toEqual(
      new Set(["project-label@2", "project-label@3", "project-label@4"]),
    );
    for (const [index, version] of saved.entries()) {
      expect(await readVersion(project, version.reference)).toMatchObject(
        edits[index]!,
      );
    }
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});
