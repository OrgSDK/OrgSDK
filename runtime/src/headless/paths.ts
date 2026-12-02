import { createHash } from "node:crypto";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { safeDirectory } from "../plugin-store";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export async function sessionPaths(project: string, name: string) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) {
    throw new Error(
      "Use a session name of up to 64 lowercase letters, digits, hyphens or underscores.",
    );
  }
  const root = await realpath(project);
  const stateHome = resolve(
    process.env.XDG_STATE_HOME || join(homedir(), ".local/state"),
  );
  const state = join(stateHome, "orgsdk", "headless", hash(root));
  await safeDirectory(state);
  const uid = process.getuid!();
  const sockets = `/tmp/orgsdk-headless-${uid}`;
  await mkdir(sockets, { mode: 0o700 }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    },
  );
  const owner = await lstat(sockets);
  if (!owner.isDirectory() || owner.uid !== uid || (owner.mode & 0o077) !== 0) {
    throw new Error(
      "The session socket directory must be private to the current user.",
    );
  }
  return {
    state,
    projectId: hash(root),
    ownerId: String(uid),
    workspace: join(root, "workspace"),
    runner: join(state, "runner"),
    history: join(state, "history"),
    latest: join(state, `${name}.latest`),
    lease: join(state, `${name}.sqlite`),
    socket: join(sockets, hash(JSON.stringify([state, name]))),
  };
}
