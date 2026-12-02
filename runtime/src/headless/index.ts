import { fork } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CellReply, SessionHistory } from "../sessions/types";
import { SessionJournal } from "../sessions/journal";
import { isTerminal, recoverHistory } from "../sessions/records";
import { SessionEvents } from "../sessions/events";
import { sessionLimits } from "../sessions/configuration";
import { SessionRedactor } from "../sessions/redaction";
import { packageRevision } from "./packages";
import { sessionPaths } from "./paths";
import { request, unwrap } from "./protocol";
import type { HeadlessCode, HeadlessPackage } from "./contracts";
export { sdkForPins } from "./packages";

async function start<T>(
  project: string,
  name: string,
  packages: HeadlessPackage[],
  oneOff?: HeadlessCode,
): Promise<T> {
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

function disconnected(error: unknown) {
  return (
    error instanceof Error &&
    "code" in error &&
    ["ENOENT", "ECONNREFUSED"].includes(String(error.code))
  );
}

export async function inspectSession(
  project: string,
  name: string,
): Promise<SessionHistory> {
  const paths = await sessionPaths(project, name);
  try {
    return await request(paths.socket, { operation: "inspect" });
  } catch (error) {
    if (!disconnected(error)) throw error;
  }
  const id = await readFile(paths.latest, "utf8").catch((error: unknown) => {
    if (
      disconnected(error) &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(name)
    )
      return name;
    if (disconnected(error))
      throw new Error(`Unknown session '${name}'. Open a named session first.`);
    throw error;
  });
  const history = await new SessionJournal(paths.history).load(id);
  if (id !== name && !isTerminal(history.status)) {
    recoverHistory(
      new SessionEvents(
        history,
        sessionLimits({ historyDirectory: paths.history }),
        new SessionRedactor(),
      ),
    );
  }
  return history;
}

export async function closeSession(
  project: string,
  name: string,
): Promise<SessionHistory> {
  const paths = await sessionPaths(project, name);
  try {
    return await request(paths.socket, { operation: "close" });
  } catch (error) {
    if (!disconnected(error)) throw error;
    const history = await inspectSession(project, name);
    if (!isTerminal(history.status)) {
      throw new Error("Close the live session using its name.");
    }
    return history;
  }
}

export async function executeCode(
  project: string,
  code: HeadlessCode,
): Promise<CellReply> {
  const packages = code.packages ?? [];
  if (!code.session) {
    const { packages: _pins, ...oneOff } = code;
    return start<CellReply>(project, crypto.randomUUID(), packages, oneOff);
  }
  const name = code.session;
  const paths = await sessionPaths(project, name);
  try {
    return await request(paths.socket, {
      operation: "execute",
      revision:
        code.packages === undefined ? undefined : packageRevision(packages),
      source: code.source,
      executionSource: code.executionSource,
      inputs: code.inputs,
      outputSchema: code.outputSchema,
    });
  } catch (error) {
    if (disconnected(error))
      throw new Error(
        `Session '${name}' is not live. Open a named session first.`,
      );
    throw error;
  }
}
