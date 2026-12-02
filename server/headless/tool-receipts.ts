import { createHash, randomUUID } from "node:crypto";
import { rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  readPrivateText,
  sessionPaths,
} from "../../runtime/src/headless/paths";
import { withProjectDirectory } from "../../runtime/src/project-files";
import { canonicalJson } from "../shared/validation";
import { loadHeadlessRuntime } from "./runtime";

export const keyedTools = new Set([
  "execute_code",
  "open_session",
  "execute_cell",
  "read_session",
  "close_session",
  "validate_code",
  "run_tests",
  "run_action",
  "run_action_in_session",
]);

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const fields = z.record(z.string(), z.json());
const metadata = z.object({
  session: z.uuid(),
  envelope: fields,
  events: z.array(z.int().positive()),
});
const receiptSchema = z.discriminatedUnion("kind", [
  metadata.extend({
    kind: z.literal("run"),
    run: z.uuid(),
    hasResult: z.boolean(),
  }),
  metadata.extend({
    kind: z.literal("session"),
    cells: z.array(
      z.object({ id: z.uuid(), status: z.string(), keys: z.array(z.string()) }),
    ),
  }),
  z.object({ kind: z.literal("report"), value: fields }),
]);
type Receipt = z.infer<typeof receiptSchema>;
const eventList = z.array(z.object({ cursor: z.int().positive() }));

function receipt(name: string, value: unknown): Receipt {
  // Work from the wire representation so omitted optional fields stay omitted on retry.
  const body = fields.parse(JSON.parse(JSON.stringify(value)));
  if (name === "validate_code" || name === "run_tests") {
    return { kind: "report", value: body };
  }
  const { events: data, ...rest } = body;
  const events = eventList.parse(data).map((event) => event.cursor);
  if ("cell" in rest) {
    const { cell: _cell, result: _result, ...envelope } = rest;
    return {
      kind: "run",
      session: z.uuid().parse(body.sessionId),
      run: z.uuid().parse(body.id),
      envelope,
      events,
      hasResult: "result" in rest,
    };
  }
  const { cells: history, ...envelope } = rest;
  const cells = z
    .array(fields)
    .parse(history)
    .map((cell) => ({
      id: z.uuid().parse(cell.id),
      status: z.string().parse(cell.status),
      keys: Object.keys(cell),
    }));
  return {
    kind: "session",
    session: z.uuid().parse(body.id),
    envelope,
    events,
    cells,
  };
}

async function restore(project: string, recorded: Receipt): Promise<unknown> {
  if (recorded.kind === "report") {
    return recorded.value;
  }
  const runtime = await loadHeadlessRuntime();
  const history = await runtime.inspectSession(project, recorded.session);
  const byCursor = new Map(
    history.events.map((event) => [event.cursor, event]),
  );
  const events = recorded.events.map((cursor) => {
    const event = byCursor.get(cursor);
    if (!event) {
      throw new Error("The event referenced by this request is missing.");
    }
    return event;
  });
  if (recorded.kind === "run") {
    const cell = history.cells.find((cell) => cell.runId === recorded.run);
    if (!cell) {
      throw new Error("The run referenced by this request is missing.");
    }
    return {
      ...recorded.envelope,
      cell,
      events,
      ...(recorded.hasResult ? { result: cell.result } : {}),
    };
  }
  const cells = recorded.cells.map((snapshot) => {
    const value = history.cells.find((cell) => cell.id === snapshot.id);
    if (!value) {
      throw new Error("The cell referenced by this request is missing.");
    }
    const keys = new Set(snapshot.keys);
    const cell = Object.fromEntries(
      Object.entries(value).filter(([key]) => keys.has(key)),
    );
    return { ...cell, status: snapshot.status };
  });
  return { ...recorded.envelope, cells, events };
}

export async function runOnce(
  project: string,
  name: string,
  key: string,
  args: unknown,
  operation: () => Promise<unknown>,
) {
  // Initialize the same ignored private state directory used for the session journal.
  await sessionPaths(project, "requests");
  return withProjectDirectory(
    project,
    "orgsdk/.local/requests",
    true,
    async (dir) => {
      const directory = await stat(dir);
      if (directory.uid !== process.getuid?.() || directory.mode & 0o077) {
        throw new Error(
          "The request directory must be private to the current user.",
        );
      }
      const claim = join(dir, hash(key));
      const digest = hash(canonicalJson({ name, args }));
      const completed = claim + ".json";
      try {
        // Claim before executing. A crashed owner leaves a reservation which prevents a second effect.
        await writeFile(claim, digest, {
          flag: "wx",
          mode: 0o600,
          flush: true,
        });
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          error.code === "EEXIST"
        )) {
          throw error;
        }
        const original = await readPrivateText(claim, 64);
        if (original && original !== digest) {
          throw new Error(
            "This idempotency key already belongs to different arguments or another tool.",
          );
        }
        let content: string;
        try {
          content = await readPrivateText(completed, 4_000_000);
        } catch (cause) {
          if (!(
            cause instanceof Error &&
            "code" in cause &&
            cause.code === "ENOENT"
          )) {
            throw cause;
          }
          throw new Error(
            "This request is in progress or ended before its receipt was saved. Inspect the project before retrying.",
          );
        }
        return restore(project, receiptSchema.parse(JSON.parse(content)));
      }
      const result = await operation();
      const saved = receipt(name, result);
      if (process.env.ORGSDK_REDACT_FILE) {
        await (await loadHeadlessRuntime()).assertRecordable(project, saved);
      }
      const data = JSON.stringify(saved);
      if (Buffer.byteLength(data) > 4_000_000) {
        throw new Error(
          "Request completed, but its receipt exceeds the private storage limit. Inspect the project before retrying.",
        );
      }
      const temporary = completed + "." + randomUUID() + ".tmp";
      try {
        await writeFile(temporary, data, {
          flag: "wx",
          mode: 0o600,
          flush: true,
        });
        await rename(temporary, completed);
      } finally {
        await rm(temporary, { force: true });
      }
      return result;
    },
  );
}
