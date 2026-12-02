import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { publishVersion, readVersion } from "./actions-store";
import { readPackagePins } from "./packages";

test("a checkout cannot link its action output or selected package metadata to another project", async () => {
  const project = await mkdtemp(join(tmpdir(), "orgsdk-project-paths-"));
  const neighbor = await mkdtemp(join(tmpdir(), "orgsdk-neighbor-"));
  try {
    const directory = join(project, "orgsdk");
    await mkdir(directory);
    await symlink(neighbor, join(directory, "actions"));
    await rejects(
      publishVersion(project, {
        format: 1,
        name: "one",
        description: "Return one",
        source: "return 1;",
        input_schema: {},
        output_schema: {},
        packages: [],
        cases: [{ name: "one", inputs: {}, expected: 1 }],
        execution: { mode: "either", requires: [], provides: [] },
      }),
    );
    expect(await readdir(neighbor)).toEqual([]);
    await rejects(readVersion(project, "one@1"));
    await mkdir(join(directory, "packages"));
    const fixture = join(neighbor, "example.json");
    await writeFile(fixture, "{}");
    await symlink(fixture, join(directory, "packages", "example.json"));
    await rejects(
      readPackagePins(project),
      (error: NodeJS.ErrnoException) => error.code === "ELOOP",
    );
  } finally {
    await Promise.all(
      [project, neighbor].map((path) =>
        rm(path, { recursive: true, force: true }),
      ),
    );
  }
});
