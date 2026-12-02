import { z } from "zod";
import type { Plugin } from "./contract";
import { spawnJob } from "./spawn-job";
import { MAX_VALUE_BYTES } from "./sessions/values";

const toolOutputSchema = z.object({ result: z.json() });

export async function invokeSessionTool(
  options: Omit<Parameters<typeof spawnJob>[0], "name">,
  plugin: Plugin,
  name: string,
  input: Record<string, unknown>,
  capability: string,
  signal: AbortSignal,
): Promise<unknown> {
  const { child, kill } = spawnJob(
    { ...options, name: `orgsdk-session-tool-${crypto.randomUUID()}` },
    "pipe",
  );
  signal.addEventListener("abort", kill, { once: true });
  const exited = child.exited.catch(() => 1);
  try {
    child.stdin.end(
      JSON.stringify({
        type: "session_plugin_call",
        agentId: options.agentId,
        capability,
        plugin,
        name,
        args: input,
      }),
    );
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of child.stdout) {
      const buffer = Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > MAX_VALUE_BYTES + 1024) {
        throw new Error("Plugin function output exceeds session limit");
      }
      chunks.push(buffer);
    }
    const code = await exited;
    signal.throwIfAborted();
    if (code !== 0)
      throw new Error(`Plugin function ${plugin.slug}.${name} failed`);
    const output = Buffer.concat(chunks).toString("utf8").trim();
    return toolOutputSchema.parse(JSON.parse(output.split("\n").at(-1) ?? ""))
      .result;
  } finally {
    signal.removeEventListener("abort", kill);
    kill();
    await exited;
  }
}
