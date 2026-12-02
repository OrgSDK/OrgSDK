import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { z } from "zod";

const textContent = z.object({
  isError: z.literal(false).optional(),
  content: z.tuple([z.object({ type: z.literal("text"), text: z.string() })]),
});

export async function verifyProjectMcp(
  cli: string,
  directory: string,
  env: Record<string, string>,
) {
  const project = join(directory, "mcp-project");
  await mkdir(project);
  const client = new Client({ name: "orgsdk-packaged-client", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [cli, "mcp", "--stdio", "--project", project],
        env,
        cwd: directory,
      }),
    );
    const { tools } = await client.listTools();
    assert.ok(tools.some((tool) => tool.name === "execute_code"));
    const call = async (
      name: string,
      args: Record<string, unknown>,
    ): Promise<unknown> => {
      const reply = textContent.parse(
        await client.callTool({ name, arguments: args }),
      );
      return JSON.parse(reply.content[0].text);
    };
    const root = await call("list_projects", {});
    z.object({
      projects: z.tuple([z.object({ root: z.literal(project) })]),
    }).parse(root);
    await assert.rejects(
      call("execute_code", { project: directory, source: "return 99;" }),
      /project differs/,
    );
    z.object({
      valid: z.literal(false),
      diagnostics: z.array(z.unknown()).min(1),
    }).parse(
      await call("validate_code", {
        source: "const missing: string = 42; return missing;",
      }),
    );
    const request = {
      idempotency_key: "packed-cell",
      source: "const base: number = 40; return base + 2;",
    };
    const first = await call("execute_code", request);
    const { id } = z
      .object({ id: z.uuid(), cell: z.object({ result: z.literal(42) }) })
      .parse(first);
    const retry = await promisify(execFile)(
      process.execPath,
      [cli, "tool", "call", "execute_code", "--input", JSON.stringify(request)],
      { cwd: project, env, timeout: 60_000 },
    );
    assert.deepEqual(JSON.parse(retry.stdout), first);
    z.object({ cell: z.object({ result: z.literal(42) }) }).parse(
      await call("get_run", { id }),
    );
  } finally {
    await client.close();
  }
  console.log(
    "Packed stdio MCP client listed tools, checked the project root, ran a TypeScript cell and retrieved its history.",
  );
}
