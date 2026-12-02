import { fork } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CellReply, SessionHistory } from "../sessions/types";
import {
  disconnected,
  getRun,
  inspectSession,
  runCell,
  sessionAddress,
} from "./history";
import { packageRevision } from "./packages";
import { sessionPaths } from "./paths";
import { request, unwrap } from "./protocol";
import type { HeadlessCode, HeadlessPackage } from "./contracts";
export { getRun, listRuns, inspectSession } from "./history";
import { assertRecordable } from "./privacy";
export { assertRecordable } from "./privacy";
export { packageRevision, sdkForPins } from "./packages";
export { validateCell } from "./validation";

async function start<T>(
  project: string,
  name: string,
  packages: HeadlessPackage[],
  oneOff?: HeadlessCode,
): Promise<T> {
  await assertRecordable(project, { name, packages, oneOff });
  await sessionPaths(project, name);
  const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
  const worker = fileURLToPath(
    new URL(`./owner.${extension}`, import.meta.url),
  );
  const env: NodeJS.ProcessEnv = {};
  // Do not give plugin workers the shell harness's registration tokens, provider
  // credentials, preload options, etc. Browser cache and journals are project-scoped.
  for (const key of [
    "PATH",
    "HOME",
    "XDG_STATE_HOME",
    "ORGSDK_REDACT_FILE",
    "LANG",
    "LC_ALL",
    "DISPLAY",
    "XAUTHORITY",
    "HTTPS_PROXY",
    "HTTP_PROXY",
    "NO_PROXY",
    "NODE_EXTRA_CA_CERTS",
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const child = fork(worker, [], {
    detached: !oneOff,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    env,
    execArgv: process.versions.bun ? ["--no-env-file"] : [],
  });
  return new Promise((accept, reject) => {
    const timer = setTimeout(
      () => {
        child.kill("SIGTERM");
        reject(new Error("The local session process timed out."));
      },
      oneOff ? 360_000 : 45_000,
    );
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("Local session process exited during startup."));
    });
    child.once("message", (message) => {
      clearTimeout(timer);
      if (child.connected) child.disconnect();
      child.unref();
      try {
        accept(unwrap<T>(message));
      } catch (error) {
        reject(error);
      }
    });
    child.send({ project: resolve(project), name, packages, oneOff });
  });
}

export function openSession(
  project: string,
  name: string,
  packages: HeadlessPackage[] = [],
) {
  return start<SessionHistory>(project, name, packages);
}

export async function closeSession(
  project: string,
  name: string,
): Promise<SessionHistory> {
  const { socket } = await sessionAddress(project, name);
  try {
    const current = await request<SessionHistory>(socket, {
      operation: "close",
    });
    current.cells = current.cells.map((cell) => runCell(current.id, cell));
    return current;
  } catch (error) {
    if (!disconnected(error)) throw error;
    return inspectSession(project, name);
  }
}

export async function executeCode(
  project: string,
  code: HeadlessCode,
): Promise<CellReply> {
  const packages = code.packages ?? [];
  if (!code.session) {
    const { packages: _pins, ...oneOff } = code;
    const reply = await start<CellReply>(
      project,
      crypto.randomUUID(),
      packages,
      oneOff,
    );
    return { ...reply, cell: runCell(reply.sessionId, reply.cell) };
  }
  await assertRecordable(project, code);
  const name = code.session;
  const { socket } = await sessionAddress(project, name);
  try {
    const reply = await request<CellReply>(socket, {
      operation: "execute",
      cellId: code.cellId,
      generation: code.generation,
      expectedSequence: code.expectedSequence,
      after: code.after,
      actionVersionId: code.actionVersionId,
      revision:
        code.packages === undefined ? undefined : packageRevision(packages),
      source: code.source,
      executionSource: code.executionSource,
      inputs: code.inputs,
      outputSchema: code.outputSchema,
    });
    return { ...reply, cell: runCell(reply.sessionId, reply.cell) };
  } catch (error) {
    if (disconnected(error))
      throw new Error(
        `Session '${name}' is not live. Open a named session first.`,
      );
    throw error;
  }
}

export async function cancelRun(project: string, id: string) {
  const run = await getRun(project, id);
  if (run.cell.status !== "running") return run;
  const { socket } = await sessionAddress(project, run.sessionId);
  await request(socket, { operation: "cancel", cellId: run.cell.id });
  return getRun(project, id);
}
