import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { CellRecord, SessionHistory } from "../sessions/types";
import { readPrivateText, sessionPaths } from "./paths";
import { isTerminal, recoverHistory } from "../sessions/records";
import { SessionEvents } from "../sessions/events";
import { sessionLimits } from "../sessions/configuration";
import { SessionRedactor } from "../sessions/redaction";
import { request } from "./protocol";

export function disconnected(error: unknown) {
  return (
    error instanceof Error &&
    "code" in error &&
    ["ENOENT", "ECONNREFUSED"].includes(String(error.code))
  );
}

export function runCell(sessionId: string, cell: CellRecord) {
  // A caller chooses the retry key (cell.id), scoped to one session. Run IDs
  // include that session so a second, independent call can reuse its retry key.
  const digest = createHash("sha256")
    .update(sessionId + "/" + cell.id)
    .digest();
  digest[6] = (digest[6]! & 15) | 128;
  digest[8] = (digest[8]! & 63) | 128;
  const hex = digest.toString("hex").slice(0, 32);
  const runId = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
  return { ...cell, runId };
}

async function loadHistory(
  directory: string,
  id: string,
): Promise<SessionHistory> {
  if (!z.uuid().safeParse(id).success) throw new Error("Session not found");
  const raw = await readPrivateText(
    join(directory, id + ".json"),
    80_000_000,
  ).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      throw new Error("Session not found");
    throw error;
  });
  const history: SessionHistory = JSON.parse(raw);
  if (
    history.version !== 1 ||
    history.id !== id ||
    !Array.isArray(history.cells) ||
    !Array.isArray(history.events)
  ) {
    throw new Error("Invalid session history");
  }
  history.cells = history.cells.map((cell) => runCell(id, cell));
  return history;
}

async function* histories(project: string) {
  const paths = await sessionPaths(project, "history");
  const { history } = paths;
  for (const file of await readdir(history, { withFileTypes: true })) {
    const id = file.name.slice(0, -5);
    if (
      file.isFile() &&
      file.name.endsWith(".json") &&
      z.uuid().safeParse(id).success
    ) {
      const record = await loadHistory(history, id);
      // Closed snapshots require no owner. A surviving open journal may have
      // lost its worker since its last atomic write.
      yield isTerminal(record.status) || record.cells.length === 0
        ? record
        : await inspectAt(history, id, paths.socket(id));
    }
  }
}

export async function listRuns(project: string) {
  const runs = [];
  for await (const history of histories(project)) {
    for (const cell of history.cells) {
      runs.push({
        sessionId: history.id,
        id: cell.runId!,
        status: cell.status,
        startedAt: cell.startedAt,
        finishedAt: cell.finishedAt,
      });
    }
  }
  return runs.sort(
    (left, right) =>
      right.startedAt.localeCompare(left.startedAt) ||
      left.id.localeCompare(right.id),
  );
}

export async function getRun(project: string, id: string) {
  if (z.uuid().safeParse(id).success) {
    for await (const history of histories(project)) {
      const cell = history.cells.find((candidate) => candidate.runId === id);
      if (cell)
        return {
          sessionId: history.id,
          configurationRevision: history.configurationRevision,
          cell,
          events: history.events.filter((event) => event.cellId === cell.id),
        };
    }
  }
  throw new Error("Run not found");
}

export async function sessionAddress(project: string, reference: string) {
  const paths = await sessionPaths(project, reference);
  // The immutable ID remains addressable even if a caller names another
  // session after it. A UUID-shaped name without a matching journal still works.
  if (z.uuid().safeParse(reference).success) {
    const journal = await lstat(join(paths.history, reference + ".json")).catch(
      (error: unknown) => {
        if (!disconnected(error)) throw error;
        return undefined;
      },
    );
    if (journal?.isFile())
      return { paths, id: reference, socket: paths.socket(reference) };
  }
  const id = await readPrivateText(paths.latest, 36).catch((error: unknown) => {
    if (!disconnected(error)) throw error;
    if (z.uuid().safeParse(reference).success) return reference;
    throw new Error(
      `Unknown session '${reference}'. Open a named session first.`,
    );
  });
  if (!z.uuid().safeParse(id).success)
    throw new Error("Invalid session history pointer.");
  return { paths, id, socket: paths.socket(id) };
}

export async function inspectSession(project: string, reference: string) {
  const { paths, id, socket } = await sessionAddress(project, reference);
  return inspectAt(paths.history, id, socket);
}

async function inspectAt(directory: string, id: string, socket: string) {
  try {
    const current = await request<SessionHistory>(socket, {
      operation: "inspect",
    });
    current.cells = current.cells.map((cell) => runCell(current.id, cell));
    return current;
  } catch (error) {
    if (!disconnected(error)) throw error;
  }
  const record = await loadHistory(directory, id);
  if (!isTerminal(record.status)) {
    recoverHistory(
      new SessionEvents(
        record,
        sessionLimits({ historyDirectory: directory }),
        new SessionRedactor(),
      ),
    );
  }
  return record;
}
