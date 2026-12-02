import { createServer } from "node:net";
import { rename, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { errorText } from "../sessions/values";
import { openEnvironment } from "./environment";
import { sessionPaths } from "./paths";
import { privateValues, protectRecords } from "./privacy";
import { commandSchema, readMessage, startSchema } from "./protocol";

function reserveName(path: string, name: string) {
  const lease = new DatabaseSync(path);
  try {
    lease.exec("BEGIN IMMEDIATE");
    return lease;
  } catch (error) {
    lease.close();
    if (error instanceof Error && "errcode" in error && error.errcode === 5) {
      throw new Error(
        `Session '${name}' is already open. Inspect or close it first.`,
      );
    }
    throw error;
  }
}

async function sendReply(message: { value: unknown } | { error: string }) {
  if (!process.connected) return;
  // The parent disconnects only after receiving the complete reply. Node can
  // otherwise close the IPC channel while a large cell result is still queued.
  const received = once(process, "disconnect");
  process.send!(message);
  await received;
}

async function serve(message: unknown) {
  const { project, name, packages, oneOff } = startSchema.parse(message);
  const privacy = protectRecords(await privateValues(project));
  delete process.env.ORGSDK_REDACT_FILE;
  privacy.check({ name, packages, oneOff });
  const paths = await sessionPaths(project, name);
  // The kernel releases this lease even after SIGKILL. Publish the most recent
  // session ID only after the worker and its private socket are both ready.
  const lease = oneOff ? undefined : reserveName(paths.lease, name);
  const releaseName = () => {
    if (lease?.isOpen) lease.close();
  };
  const server = createServer({ allowHalfOpen: true });
  let live: Awaited<ReturnType<typeof openEnvironment>> | undefined;
  const stop = () => void live?.close();
  process.once("disconnect", stop);
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    const environment = await openEnvironment(paths, packages, privacy, () => {
      if (server.listening) server.close();
    });
    live = environment;
    if (!process.connected) return;
    server.on("connection", (socket) => {
      socket.setTimeout(315_000, () => socket.destroy());
      const dispatch = async () => {
        const command = commandSchema.parse(
          await readMessage(socket, 1_000_000),
        );
        switch (command.operation) {
          case "cancel":
            await environment.cancel(command.cellId);
            releaseName();
            return {};
          case "inspect":
            return environment.inspect();
          case "execute":
            if (oneOff)
              throw new Error("Open a named session to append more cells.");
            return environment.execute(command, command.revision);
          case "close": {
            const history = await environment.close();
            releaseName();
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
    server.listen(paths.socket(environment.session.id));
    await once(server, "listening");
    const closed = once(server, "close");
    if (oneOff) {
      let result;
      try {
        result = await environment.execute(oneOff);
      } finally {
        await environment.close();
      }
      await sendReply({ value: result });
    } else {
      const temporary = paths.latest + "." + crypto.randomUUID() + ".tmp";
      try {
        await writeFile(temporary, environment.session.id, {
          mode: 0o600,
          flag: "wx",
        });
        await rename(temporary, paths.latest);
      } finally {
        await rm(temporary, { force: true });
      }
      if (!process.connected) return;
      process.removeListener("disconnect", stop);
      await sendReply({ value: environment.session });
    }
    await closed;
  } finally {
    process.removeListener("disconnect", stop);
    if (server.listening) server.close();
    try {
      await live?.close();
    } finally {
      releaseName();
    }
  }
}

process.umask(0o077);
process.once("message", (message) => {
  void serve(message).catch(async (error) => {
    process.exitCode = 1;
    await sendReply({ error: errorText(error) }).catch(() => undefined);
  });
});
