import { connect, type Socket } from "node:net";
import { z } from "zod";
import { packageSchema } from "./packages";

const fields = z.record(z.string(), z.json());
const codeSchema = z.object({
  source: z.string(),
  cellId: z.uuid().optional(),
  generation: z.int().positive().optional(),
  expectedSequence: z.int().nonnegative().optional(),
  after: z.int().nonnegative().optional(),
  actionVersionId: z.string().max(256).optional(),
  inputs: fields.optional(),
  executionSource: z.string().optional(),
  outputSchema: fields.optional(),
});

export const startSchema = z.object({
  project: z.string(),
  name: z.string(),
  packages: z.array(packageSchema).max(100),
  oneOff: codeSchema.optional(),
});

export const commandSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("inspect") }),
  z.object({ operation: z.literal("cancel"), cellId: z.uuid() }),
  z.object({ operation: z.literal("close") }),
  codeSchema.extend({
    operation: z.literal("execute"),
    revision: z.string().optional(),
  }),
]);

export async function readMessage(
  socket: Socket,
  limit: number,
): Promise<unknown> {
  return new Promise((accept, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    // A Socket async iterator destroys the duplex stream on EOF. Keep its
    // writable half alive so the owner can reply after reading the request.
    socket.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        socket.destroy(new Error("Session message exceeds the byte limit."));
        return;
      }
      chunks.push(chunk);
    });
    socket.once("error", reject);
    socket.once("close", () =>
      reject(new Error("Local session connection closed before replying.")),
    );
    socket.once("end", () => {
      try {
        accept(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export function unwrap<T>(message: unknown): T {
  const result = z
    .union([z.object({ error: z.string() }), z.object({ value: z.unknown() })])
    .parse(message);
  if ("error" in result) throw new Error(result.error);
  // The private socket's sole writer is the session owner. Both endpoints share this contract.
  return result.value as T;
}

export async function request<T>(
  address: string,
  command: unknown,
): Promise<T> {
  const socket = connect(address);
  socket.setTimeout(315_000, () =>
    socket.destroy(new Error("Session request timed out.")),
  );
  try {
    socket.end(JSON.stringify(command));
    return unwrap<T>(await readMessage(socket, 80_000_000));
  } finally {
    socket.destroy();
  }
}
