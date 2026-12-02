import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { HeadlessRun } from "../../runtime/src/headless/contracts";
import { sourceText } from "../shared/contracts";
import { inspectAction } from "./actions";
import { localTool } from "./local-tool";
import { readPackagePins } from "./packages";
import { loadHeadlessRuntime } from "./runtime";

const name = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
const sessionId = name.describe("Session name or session ID.");
const after = z.int().nonnegative().default(0);
const limit = z.int().min(1).max(100).default(100);

function runView(run: HeadlessRun) {
  const { cell } = run;
  return {
    ...run,
    id: cell.runId,
    status: cell.status === "rejected" ? "failed" : cell.status,
    inputs: cell.inputs,
    output: cell.status === "succeeded" ? { result: cell.result } : null,
    error: cell.error ?? null,
    source: cell.source,
    source_digest: cell.sourceDigest,
    configuration_revision: run.configurationRevision,
    action_version: cell.actionVersionId ?? null,
    created_at: cell.startedAt,
    updated_at: cell.finishedAt ?? cell.startedAt,
  };
}

export const sessionTools = [
  localTool(
    "open_session",
    "Open a named live TypeScript session. Use read_session to reconnect to an existing name. Close it when finished.",
    z.strictObject({
      name: name.optional(),
      action: z
        .string()
        .optional()
        .describe("Use the exact package pins of NAME@VERSION."),
    }),
    async (project, args) => {
      const runtime = await loadHeadlessRuntime();
      const session = args.name ?? randomUUID();
      const packages = args.action
        ? (await inspectAction(project, args.action)).packages
        : await readPackagePins(project);
      const history = await runtime.openSession(project, session, packages);
      return {
        ...history,
        name: session,
        session_id: history.id,
        sequence: history.cells.length,
      };
    },
  ),
  localTool(
    "execute_cell",
    "Execute a cell in the named live session. Supply the same cell_id to retry a cell safely and expected_sequence to guard ordering.",
    z.strictObject({
      session_id: sessionId,
      source: z.string().min(1).max(200_000),
      inputs: z.record(z.string(), z.json()).optional(),
      cell_id: z.uuid().optional(),
      generation: z.int().positive().optional(),
      expected_sequence: z.int().nonnegative().optional(),
      after: z.int().nonnegative().optional(),
    }),
    async (project, args) => {
      const runtime = await loadHeadlessRuntime();
      const reply = await runtime.executeCode(project, {
        session: args.session_id,
        source: sourceText(args.source),
        inputs: args.inputs,
        cellId: args.cell_id,
        generation: args.generation,
        expectedSequence: args.expected_sequence,
        after: args.after,
      });
      return {
        ...reply,
        id: reply.cell.runId,
        passed: reply.cell.status === "succeeded",
      };
    },
  ),
  localTool(
    "read_session",
    "Inspect a live or retained session, its cells and a page of events. Reuse the session_id in another call while it is live.",
    z.strictObject({ session_id: sessionId, after, limit }),
    async (project, args) => {
      const runtime = await loadHeadlessRuntime();
      const history = await runtime.inspectSession(project, args.session_id);
      const events = history.events
        .filter((event) => event.cursor > args.after)
        .slice(0, args.limit);
      return {
        ...history,
        session_id: history.id,
        sequence: history.cells.length,
        events,
        next_cursor: events.at(-1)?.cursor ?? args.after,
      };
    },
  ),
  localTool(
    "close_session",
    "Close the session's worker and keep its recorded history in this project.",
    z.strictObject({ session_id: sessionId }),
    async (project, args) =>
      (await loadHeadlessRuntime()).closeSession(project, args.session_id),
  ),
  localTool(
    "list_runs",
    "Find retained runs in this project, newest first.",
    z.strictObject({ offset: z.int().nonnegative().default(0), limit }),
    async (project, args) => {
      const runs = await (await loadHeadlessRuntime()).listRuns(project);
      const result = runs.slice(args.offset, args.offset + args.limit);
      return {
        runs: result,
        next_offset:
          args.offset + result.length < runs.length
            ? args.offset + result.length
            : null,
      };
    },
  ),
  localTool(
    "get_run",
    "Read a retained cell by run ID, including its source, result, diagnostics and events.",
    z.strictObject({ id: z.uuid() }),
    async (project, { id }) =>
      runView(await (await loadHeadlessRuntime()).getRun(project, id)),
  ),
  localTool(
    "get_run_events",
    "Read a page of retained events after a cursor for one run.",
    z.strictObject({ id: z.uuid(), after, limit }),
    async (project, args) => {
      const run = await (await loadHeadlessRuntime()).getRun(project, args.id);
      const events = run.events
        .filter((event) => event.cursor > args.after)
        .slice(0, args.limit)
        .map((event) => ({
          ...event,
          sequence: event.cursor,
          created_at: event.timestamp,
        }));
      return { events, next_cursor: events.at(-1)?.cursor ?? args.after };
    },
  ),
  localTool(
    "cancel_run",
    "Interrupt an active cell, ending that execution generation. Inspect the retained record after cancellation.",
    z.strictObject({ id: z.uuid() }),
    async (project, { id }) =>
      runView(await (await loadHeadlessRuntime()).cancelRun(project, id)),
  ),
];
