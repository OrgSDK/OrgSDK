import { realpath, stat } from "node:fs/promises";
import { parseArgs } from "node:util";
import {
  ProtocolError,
  INVALID_PARAMS,
  Server,
} from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import manifest from "../../package.json";
import { actionTools } from "./action-tools";
import { InvalidToolArguments } from "./local-tool";
import { packageTools } from "./package-tools";
import { projectTools } from "./project-tools";
import { sessionTools } from "./session-tools";
import { loadHeadlessRuntime } from "./runtime";

const tools = [
  ...projectTools,
  ...sessionTools,
  ...packageTools,
  ...actionTools,
];
const definitions = tools.map(({ name, description, inputSchema }) => ({
  name,
  description,
  inputSchema,
}));

async function call(project: string, name: string, args: unknown) {
  const privacy = process.env.ORGSDK_REDACT_FILE
    ? await loadHeadlessRuntime()
    : undefined;
  await privacy?.assertRecordable(project, { name, args });
  const tool = tools.find((tool) => tool.name === name);
  if (!tool) {
    throw new InvalidToolArguments(
      `Unknown tool: ${name}. Use orgsdk tool list to discover the project tools.`,
    );
  }
  try {
    const result = await tool.call(project, args);
    await privacy?.assertRecordable(project, result);
    return result;
  } catch (error) {
    if (error instanceof Error) {
      await privacy?.assertRecordable(project, error.message);
    }
    throw error;
  }
}

function listen(project: string) {
  serveStdio(() => {
    const server = new Server(
      { name: "OrgSDK", version: manifest.version },
      {
        capabilities: { tools: {} },
        instructions: `Work is saved in ${project}. Use list_projects to inspect the root. Named sessions stay open until closed.`,
      },
    );
    server.setRequestHandler("tools/list", () => ({ tools: definitions }));
    server.setRequestHandler("tools/call", async ({ params }) => {
      try {
        const result = await call(project, params.name, params.arguments ?? {});
        return {
          content: [{ type: "text", text: JSON.stringify(result) }],
          isError: false,
        };
      } catch (error) {
        if (error instanceof InvalidToolArguments) {
          throw new ProtocolError(INVALID_PARAMS, error.message);
        }
        return {
          content: [
            {
              type: "text",
              text:
                error instanceof Error ? error.message : "Project tool failed.",
            },
          ],
          isError: true,
        };
      }
    });
    return server;
  });
  // A pending tool may hold an IPC pipe or socket. EOF ends this transport
  // process, releasing its one-off child. Named sessions own their own workers.
  const disconnect = () => process.exit(0);
  process.stdin.once("end", disconnect);
  process.stdin.once("close", disconnect);
  process.once("SIGTERM", disconnect);
  process.once("SIGINT", disconnect);
}

function toolArguments(value = "{}"): unknown {
  try {
    return JSON.parse(value);
  } catch {
    throw new InvalidToolArguments("--input must contain a JSON object.");
  }
}

const usage = {
  mcp: "orgsdk mcp --stdio [--project DIRECTORY]",
  tool: "orgsdk tool list [--project DIRECTORY]\norgsdk tool call NAME [--input JSON] [--project DIRECTORY]",
};
export async function projectCli(argv: string[]) {
  const [command, ...args] = argv;
  if (command !== "mcp" && command !== "tool") {
    throw new Error("Unknown project command.");
  }
  if (args.length === 1 && ["--help", "-h"].includes(args[0] ?? "")) {
    console.log(usage[command]);
    return 0;
  }
  try {
    const { positionals, values, tokens } = parseArgs({
      args,
      options: {
        project: { type: "string" },
        stdio: { type: "boolean" },
        input: { type: "string" },
      },
      allowPositionals: true,
      strict: true,
      tokens: true,
    });
    const flags = tokens
      .filter((token) => token.kind === "option")
      .map((token) => token.name);
    if (
      new Set(flags).size !== flags.length ||
      values.project?.trim() === "" ||
      (command === "mcp"
        ? values.input !== undefined
        : values.stdio !== undefined)
    ) {
      throw new InvalidToolArguments(usage[command]);
    }
    const project = await realpath(values.project ?? process.cwd());
    if (!(await stat(project)).isDirectory()) {
      throw new InvalidToolArguments(
        "--project must name an existing project directory.",
      );
    }
    if (command === "mcp" && values.stdio === true && !positionals.length) {
      listen(project);
      return 0;
    }
    if (
      command === "tool" &&
      positionals.length === 1 &&
      positionals[0] === "list" &&
      values.input === undefined
    ) {
      console.log(JSON.stringify({ tools: definitions }));
      return 0;
    }
    if (
      command === "tool" &&
      positionals.length === 2 &&
      positionals[0] === "call" &&
      positionals[1]
    ) {
      const result = await call(
        project,
        positionals[1],
        toolArguments(values.input),
      );
      console.log(JSON.stringify(result));
      return result &&
        typeof result === "object" &&
        (("passed" in result && result.passed === false) ||
          ("valid" in result && result.valid === false))
        ? 1
        : 0;
    }
    throw new InvalidToolArguments(usage[command]);
  } catch (error) {
    console.error(
      JSON.stringify({
        error: error instanceof Error ? error.message : "Project tool failed.",
      }),
    );
    const invalidOptions =
      error instanceof Error &&
      "code" in error &&
      String(error.code).startsWith("ERR_PARSE_ARGS_");
    return invalidOptions || error instanceof InvalidToolArguments ? 2 : 1;
  }
}
