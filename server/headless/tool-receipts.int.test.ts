import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { z } from "zod";
import { sessionTools } from "./session-tools";
import { projectTools } from "./project-tools";
import { runOnce } from "./tool-receipts";

const tools = [...projectTools, ...sessionTools];

async function call(project: string, name: string, args: unknown) {
  const tool = tools.find((entry) => entry.name === name);
  if (!tool) {
    throw new Error("Unknown tool");
  }
  const value = await tool.call(project, args);
  return z.json().parse(JSON.parse(JSON.stringify(value)));
}

test("keyed operations reserve the project key before effects and retain interrupted claims", async () => {
  const project = await mkdtemp(join(tmpdir(), "orgsdk-retry-"));
  try {
    let invoked = 0;
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const execute = async () => {
      invoked++;
      started.resolve();
      await release.promise;
      return { passed: true };
    };
    const first = runOnce(project, "run_tests", "key", { count: 2 }, execute);
    await started.promise;
    try {
      await rejects(
        runOnce(project, "run_tests", "key", { count: 2 }, execute),
        /in progress/,
      );
      await rejects(
        runOnce(project, "run_tests", "key", { count: 3 }, execute),
        /different arguments/,
      );
    } finally {
      release.resolve();
    }
    expect(await first).toEqual({ passed: true });
    expect(
      await runOnce(project, "run_tests", "key", { count: 2 }, execute),
    ).toEqual({ passed: true });
    await rejects(
      runOnce(project, "run_tests", "interrupted", {}, async () => {
        throw new Error("interrupted test");
      }),
      /interrupted test/,
    );
    await rejects(
      runOnce(project, "run_tests", "interrupted", {}, execute),
      /ended before/,
    );
    expect(invoked).toBe(1);
  } finally {
    await rm(project, { recursive: true, force: true });
  }
});

test("a moved project replays cell and session receipts without storing their contents twice", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orgsdk-receipt-move-"));
  let root = join(directory, "origin");
  await mkdir(root);
  const open = { name: "review", idempotency_key: "open-key" };
  const cell = {
    session_id: "review",
    source: "const privateLabel = 'receipt-marker'; return privateLabel;",
    idempotency_key: "cell-key",
  };
  const inspect = { session_id: "review", idempotency_key: "inspect-key" };
  const close = { session_id: "review", idempotency_key: "close-key" };
  try {
    const opened = await call(root, "open_session", open);
    const executed = await call(root, "execute_cell", cell);
    const inspected = await call(root, "read_session", inspect);
    const closed = await call(root, "close_session", close);
    const moved = join(directory, "moved");
    await rename(root, moved);
    root = moved;
    expect(await call(root, "open_session", open)).toEqual(opened);
    expect(await call(root, "execute_cell", cell)).toEqual(executed);
    expect(await call(root, "read_session", inspect)).toEqual(inspected);
    expect(await call(root, "close_session", close)).toEqual(closed);
    expect(await call(root, "list_runs", {})).toMatchObject({
      runs: [expect.objectContaining({ status: "succeeded" })],
    });
    const dir = join(root, "orgsdk/.local/requests");
    const files = await readdir(dir);
    for (const file of files) {
      expect(await readFile(join(dir, file), "utf8")).not.toContain(
        "receipt-marker",
      );
    }
    await rejects(
      call(root, "validate_code", {
        source: "return 1;",
        input_schema: { $ref: "https://example.invalid/schema" },
      }),
      /inline JSON Schemas/,
    );
  } finally {
    await call(root, "close_session", { session_id: "review" }).catch(() => {});
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);
