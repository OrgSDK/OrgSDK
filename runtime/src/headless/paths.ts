import { createHash } from "node:crypto";
import { lstat, open, realpath, rename, rm, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { safeDirectory } from "../plugin-store";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

function missing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function readPrivateText(file: string, maximumBytes?: number) {
  const handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid!() ||
      stat.mode & 0o077
    ) {
      throw new Error(
        "OrgSDK private files must be regular files readable only by their owner.",
      );
    }
    if (maximumBytes !== undefined && stat.size > maximumBytes)
      throw new Error("Private file exceeds its byte limit.");
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

async function privateDirectory(path: string) {
  await safeDirectory(path);
  const stat = await lstat(path);
  if (stat.uid !== process.getuid!() || stat.mode & 0o077) {
    throw new Error(
      "OrgSDK private directories must be accessible only to their owner.",
    );
  }
}

export async function sessionPaths(project: string, name: string) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) {
    throw new Error(
      "Use a session name of up to 64 lowercase letters, digits, hyphens or underscores.",
    );
  }
  const root = await realpath(project);
  const state = join(root, "orgsdk", ".local");
  await privateDirectory(state);
  const ignore = join(state, ".gitignore");
  // The ignore rule travels with this private directory, including before git init.
  try {
    if ((await readPrivateText(ignore, 1024)).trim() !== "*") {
      throw new Error(
        "The private orgsdk/.local/.gitignore must contain only *.",
      );
    }
  } catch (error) {
    if (!missing(error)) throw error;
    const temporary = join(state, `.ignore-${crypto.randomUUID()}`);
    try {
      await writeFile(temporary, "*\n", { flag: "wx", mode: 0o600 });
      await rename(temporary, ignore);
    } finally {
      await rm(temporary, { force: true });
    }
  }
  const uid = process.getuid!();
  const ownerId = String(uid);
  const sockets = `/tmp/orgsdk-headless-${uid}`;
  await privateDirectory(sockets);
  // A copied project cannot claim a different project's live owner or signed-in
  // browser profile by copying metadata. A same-filesystem rename keeps this identity.
  const directory = await lstat(root, { bigint: true });
  const projectId = hash(
    `${directory.dev}/${directory.ino}/${directory.birthtimeNs}`,
  );
  const stateHome = resolve(
    process.env.XDG_STATE_HOME || join(homedir(), ".local/state"),
  );
  const machine = join(stateHome, "orgsdk", "project-local", projectId);
  await privateDirectory(machine);
  const history = join(state, "history");
  await privateDirectory(history);
  const previousWorkspace = join(root, "workspace");
  const existing = await lstat(previousWorkspace).catch((error: unknown) => {
    if (!missing(error)) throw error;
    return undefined;
  });
  if (existing && !existing.isDirectory())
    throw new Error("Unsafe project workspace directory.");
  return {
    state,
    projectId,
    ownerId,
    workspace: existing ? previousWorkspace : join(state, "workspace"),
    runner: join(machine, "runner"),
    history,
    latest: join(state, `${name}.latest`),
    lease: join(machine, `${name}.sqlite`),
    socket: (id: string) => join(sockets, hash(JSON.stringify([machine, id]))),
  };
}
