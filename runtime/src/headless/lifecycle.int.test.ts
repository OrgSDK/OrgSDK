import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  closeSession,
  executeCode,
  inspectSession,
  openSession,
} from "./index";
import type { HeadlessPackage } from "./contracts";

const pin: HeadlessPackage = {
  slug: "sample",
  version: "1.0.0",
  package_url: "https://example.invalid/sample.mjs",
  digest: "0".repeat(64),
  distribution: "external",
  contract_version: 1,
  auth: {},
  tools: [
    {
      name: "label",
      parameters: [{ name: "value", type: "string" }],
      returnType: "Promise<string>",
    },
  ],
};

test("separate shell calls retain typed state, reject pin drift, and keep history after close", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "orgsdk-headless-lifecycle-"));
  const project = join(temporary, "project");
  const other = join(temporary, "other");
  const previous = process.env.XDG_STATE_HOME;
  process.env.XDG_STATE_HOME = join(temporary, "state");
  const session = "review";
  let open = false;
  try {
    await Promise.all([mkdir(project), mkdir(other)]);
    const initial = await openSession(project, session, [pin]);
    open = true;
    expect(initial.status).toBe("idle");
    await expect(openSession(project, session)).rejects.toThrow(/already open/);
    await expect(inspectSession(other, session)).rejects.toThrow(
      /Unknown session/,
    );
    await expect(
      executeCode(project, {
        source: "throw Error('must not run')",
        session,
        packages: [],
      }),
    ).rejects.toThrow(/pins differ/);

    const started = await executeCode(project, {
      session,
      source: 'const name: string = "Review"; return name;',
    });
    expect(started.cell.result).toBe("Review");
    const failed = await executeCode(project, {
      session,
      source: "return sample.label({value: 3})",
    });
    expect(failed.cell.status).toBe("rejected");
    expect(failed.cell.diagnostics?.length).toBeGreaterThan(0);
    const repaired = await executeCode(project, {
      session,
      source: 'return name+" complete";',
    });
    expect(repaired.cell.result).toBe("Review complete");
    expect((await inspectSession(project, session)).cells).toHaveLength(3);
    expect((await closeSession(project, session)).status).toBe("closed");
    open = false;
    expect((await inspectSession(project, session)).cells[2]?.result).toBe(
      "Review complete",
    );
    const next = await openSession(project, session);
    open = true;
    expect(next.id).not.toBe(initial.id);
    expect(next.cells).toHaveLength(0);
    expect((await inspectSession(project, initial.id)).status).toBe("closed");

    const single = await executeCode(project, {
      source: "return defineParams(z.object({value:z.number()})).value * 2;",
      inputs: { value: 21 },
    });
    expect(single.cell.result).toBe(42);
    expect((await inspectSession(project, single.sessionId)).status).toBe(
      "closed",
    );
  } finally {
    if (open) await closeSession(project, session);
    if (previous === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = previous;
    await rm(temporary, { recursive: true, force: true });
  }
}, 90_000);
