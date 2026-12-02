import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("the default launcher gives the first project check without touching installation data", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orgsdk-first-command-"));
  try {
    const cli = new URL("./orgsdk.mjs", import.meta.url).pathname;
    const options = {
      cwd: directory,
      encoding: "utf8",
      timeout: 3000,
      env: { HOME: directory, ORGSDK_DATA_DIR: directory },
    };
    const usage = execFileSync(process.execPath, [cli], options);
    assert.match(usage, /orgsdk tool call list_projects/);
    assert.equal(
      usage,
      execFileSync(process.execPath, [cli, "--help"], options),
    );
    assert.doesNotMatch(usage, /start the platform/i);
    for (const command of [
      "start",
      "server",
      "executor",
      "backup",
      "restore",
      "migrate",
      "reset-password",
      "--port",
    ]) {
      const result = spawnSync(process.execPath, [cli, command], options);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /installation-2.10.md/);
    }
    assert.deepEqual(await readdir(directory), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
