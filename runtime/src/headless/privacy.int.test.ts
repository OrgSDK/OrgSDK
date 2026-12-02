import { expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertRecordable,
  closeSession,
  executeCode,
  inspectSession,
  openSession,
} from "./index";

test("the owner rejects known secret literals before acceptance and masks result and log echoes", async () => {
  const parent = await mkdtemp(join(tmpdir(), "orgsdk-protected-"));
  const project = join(parent, "project");
  const file = join(parent, "protected.json");
  const previousState = process.env.XDG_STATE_HOME;
  const previousFile = process.env.ORGSDK_REDACT_FILE;
  const value = "synthetic-private-value";
  try {
    await mkdir(project);
    process.env.XDG_STATE_HOME = join(parent, "machine");
    await writeFile(file, JSON.stringify([value]), { mode: 0o600 });
    process.env.ORGSDK_REDACT_FILE = file;
    const session = await openSession(project, "demo");
    await expect(
      executeCode(project, {
        session: "demo",
        source: 'return "' + value + '";',
      }),
    ).rejects.toThrow(/protected value/);
    delete process.env.ORGSDK_REDACT_FILE;
    await expect(
      executeCode(project, {
        session: "demo",
        source: "return true;",
        inputs: { nested: { [value]: true } },
      }),
    ).rejects.toThrow(/protected value/);
    const code =
      'const value=["synthetic","private","value"].join("-"); console.log(value); return { [value]: value };';
    const reply = await executeCode(project, { session: "demo", source: code });
    expect(reply.cell.result).toEqual({ "[redacted]": "[redacted]" });
    expect(await inspectSession(project, session.id)).toMatchObject({
      cells: [{ source: code }],
    });
    await closeSession(project, "demo");
    const journal = await readFile(
      join(project, "orgsdk", ".local", "history", session.id + ".json"),
      "utf8",
    );
    expect(journal).not.toContain(value);
    expect(journal).toContain("[redacted]");
    process.env.ORGSDK_REDACT_FILE = file;
    await chmod(file, 0o644);
    await expect(assertRecordable(project, {})).rejects.toThrow(
      /owner-private/,
    );
    await chmod(file, 0o600);
    const link = join(parent, "link");
    await symlink(file, link);
    process.env.ORGSDK_REDACT_FILE = link;
    await expect(assertRecordable(project, {})).rejects.toThrow(/no symlinks/);
    const inside = join(project, "inside.json");
    await writeFile(inside, "[]", { mode: 0o600 });
    process.env.ORGSDK_REDACT_FILE = inside;
    await expect(assertRecordable(project, {})).rejects.toThrow(
      /outside the project/,
    );
  } finally {
    await closeSession(project, "demo").catch(() => undefined);
    if (previousFile === undefined) delete process.env.ORGSDK_REDACT_FILE;
    else process.env.ORGSDK_REDACT_FILE = previousFile;
    if (previousState === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = previousState;
    await rm(parent, { recursive: true, force: true });
  }
}, 60_000);
