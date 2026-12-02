import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cancelRun,
  closeSession,
  executeCode,
  getRun,
  inspectSession,
  listRuns,
  openSession,
} from "./index";

test("named sessions isolate two projects, deduplicate retries and retain local history after a move", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "orgsdk-headless-move-"));
  let project = join(temporary, "alpha");
  const other = join(temporary, "beta");
  const previous = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = join(temporary, "machine");
  try {
    await Promise.all([mkdir(project), mkdir(other)]);
    const [first, second] = await Promise.all([
      openSession(project, "review"),
      openSession(other, "review"),
    ]);
    expect(first.scope.projectId).not.toBe(second.scope.projectId);
    const cellId = crypto.randomUUID();
    const code = {
      source: 'await writeFile("count.txt", "1"); return "alpha";',
      expectedSequence: 0,
      generation: 1,
      cellId,
      session: first.id,
    };
    const original = await executeCode(project, code);
    expect(original.cell.result).toBe("alpha");
    const retry = await executeCode(project, code);
    expect(retry.cell.runId).toBe(original.cell.runId);
    expect((await inspectSession(project, first.id)).cells.length).toBe(1);
    await expect(
      executeCode(project, { ...code, source: "return 2;" }),
    ).rejects.toThrow(/different payload/);
    const otherResult = await executeCode(other, {
      ...code,
      source: 'return "beta";',
      session: second.id,
    });
    const runId = original.cell.runId!;
    expect(otherResult.cell.runId).not.toBe(runId);
    await expect(getRun(other, runId)).rejects.toThrow(/not found/i);
    await expect(inspectSession(other, first.id)).rejects.toThrow(/not found/i);
    await Promise.all([
      closeSession(project, first.id),
      closeSession(other, second.id),
    ]);
    const privatePath = join(project, "orgsdk", ".local");
    expect(
      await readFile(join(privatePath, "workspace", "count.txt"), "utf8"),
    ).toBe("1");
    execFileSync("git", ["init", "-q", project]);
    execFileSync(
      "git",
      [
        "check-ignore",
        "--quiet",
        "orgsdk/.local/history/" + first.id + ".json",
      ],
      { cwd: project },
    );
    expect(
      (await stat(join(privatePath, "history", first.id + ".json"))).mode &
        0o777,
    ).toBe(0o600);
    const moved = join(temporary, "moved-project");
    await rename(project, moved);
    project = moved;
    expect((await inspectSession(project, "review")).id).toBe(first.id);
    const found = await getRun(project, runId);
    expect(found.cell.source).toBe(code.source);
    expect(found.events.map((event) => event.kind)).toContain("cell.succeeded");
    expect((await listRuns(project)).map((run) => run.id)).toEqual([runId]);
    const standalone = await executeCode(project, { source: "return 3;" });
    expect((await getRun(project, standalone.cell.runId!)).cell.result).toBe(3);
    expect(await listRuns(project)).toHaveLength(2);
  } finally {
    await Promise.allSettled([
      closeSession(project, "review"),
      closeSession(other, "review"),
    ]);
    if (previous === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = previous;
    await rm(temporary, { recursive: true, force: true });
  }
}, 90_000);

test("cancellation targets only the running cell and preserves its terminal journal", async () => {
  const project = await mkdtemp(join(tmpdir(), "orgsdk-headless-cancel-"));
  const previous = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = join(project, "machine");
  try {
    await openSession(project, "review");
    const running = executeCode(project, {
      session: "review",
      source: "await new Promise<void>(() => {});",
    });
    let runId: string | undefined;
    for (let attempt = 0; attempt < 100; attempt++) {
      runId = (await listRuns(project)).find(
        (run) => run.status === "running",
      )?.id;
      if (runId) break;
      await Bun.sleep(50);
    }
    expect(runId).toBeDefined();
    const cancelled = await cancelRun(project, runId!);
    expect(cancelled.cell.status).toBe("interrupted");
    expect((await running).cell.error).toContain("cancelled");
    expect((await inspectSession(project, "review")).status).toBe("lost");
  } finally {
    await closeSession(project, "review").catch(() => undefined);
    if (previous === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = previous;
    await rm(project, { recursive: true, force: true });
  }
}, 45_000);

test("a project-provided link cannot redirect private state outside the project", async () => {
  const parent = await mkdtemp(join(tmpdir(), "orgsdk-headless-private-"));
  try {
    const project = join(parent, "project");
    await mkdir(join(project, "orgsdk"), { recursive: true });
    const protectedFile = join(parent, "unrelated.txt");
    await writeFile(protectedFile, "unmodified");
    await symlink(parent, join(project, "orgsdk", ".local"));
    await expect(listRuns(project)).rejects.toThrow(/unsafe/i);
    expect(await readFile(protectedFile, "utf8")).toBe("unmodified");
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
