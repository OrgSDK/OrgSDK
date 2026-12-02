import { createServer, type Server } from "node:net";
import { rename, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { errorText } from "../sessions/values";
import { openEnvironment } from "./environment";
import { sessionPaths } from "./paths";
import { commandSchema, readMessage, startSchema } from "./protocol";

async function serve(message: unknown) {
  const { project, name, packages, oneOff } = startSchema.parse(message);
  const paths = await sessionPaths(project, name);
  if (oneOff) {
    const environment = await openEnvironment(paths, packages);
    const stop = () => void environment.close();
    process.once("disconnect", stop);
    let reply;
    try {
      if (!process.connected) return;
      reply = await environment.execute(oneOff);
    } finally {
      process.removeListener("disconnect", stop);
      await environment.close();
    }
    if (process.connected) {
      process.send!({ value: reply });
      process.disconnect!();
    }
    return;
  }

  // The kernel releases this lease even after SIGKILL. Only its owner can
  // remove a stale socket and replace this name's most recent history pointer.
  const lease = new DatabaseSync(paths.lease);
  try {
    lease.exec("BEGIN IMMEDIATE");
  } catch (error) {
    lease.close();
    if (error instanceof Error && "errcode" in error && error.errcode === 5) {
      throw new Error(
        `Session '${name}' is already open. Inspect or close it first.`,
      );
    }
    throw error;
  }
  let server: Server | undefined;
  let environment: Awaited<ReturnType<typeof openEnvironment>> | undefined;
  const releaseLease = () => {
    if (lease.isOpen) lease.close();
  };
  try {
    const live = await openEnvironment(paths, packages, () => server?.close());
    environment = live;
    if (!process.connected) return;
    server = createServer({ allowHalfOpen: true }, (socket) => {
      socket.setTimeout(315_000, () => socket.destroy());
      const dispatch = async () => {
        const command = commandSchema.parse(
          await readMessage(socket, 1_000_000),
        );
        switch (command.operation) {
          case "inspect":
            return live.inspect();
          case "execute":
            return live.execute(command, command.revision);
          case "close": {
            const history = await live.close();
            releaseLease();
            return history;
          }
        }
      };
      void dispatch().then(
        (value) => socket.end(JSON.stringify({ value })),
        (error) => socket.end(JSON.stringify({ error: errorText(error) })),
      );
      socket.on("error", () => socket.destroy());
    });
    await rm(paths.socket, { force: true });
    server.listen(paths.socket);
    await once(server, "listening");
    const pointer = paths.latest + ".tmp";
    await writeFile(pointer, live.session.id, { mode: 0o600 });
    await rename(pointer, paths.latest);
    const closed = once(server, "close");
    const stop = () => void live.close();
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    if (!process.connected) return;
    process.send!({ value: live.session });
    process.disconnect!();
    await closed;
  } finally {
    if (server?.listening) server.close();
    await environment?.close();
    releaseLease();
  }
}

process.umask(0o077);
process.once("message", (message) => {
  void serve(message).catch((error) => {
    if (process.connected) {
      process.send!({ error: errorText(error) });
      process.disconnect!();
    }
    process.exitCode = 1;
  });
});
