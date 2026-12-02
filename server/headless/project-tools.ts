import { basename } from "node:path";
import { z } from "zod";
import { sdkDeclarations } from "../../runtime/src/sdk-declarations";
import { schema, sourceText } from "../shared/contracts";
import { localTool } from "./local-tool";
import { readPackagePins } from "./packages";
import { loadHeadlessRuntime } from "./runtime";

const source = z.string().min(1).max(200_000);
const inputs = z.record(z.string(), z.json()).optional();

async function projectSdk(project: string) {
  const runtime = await loadHeadlessRuntime();
  const sdk = runtime.sdkForPins(await readPackagePins(project));
  const declarations = sdkDeclarations(
    sdk,
    new Set(sdk.plugins.map((plugin) => plugin.namespace)),
  );
  return { ...sdk, declarations };
}

export const projectTools = [
  localTool(
    "list_projects",
    "Inspect the project root this connection reads and writes.",
    z.strictObject({
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(100).default(100),
    }),
    async (project, { offset }) => ({
      projects:
        offset === 0
          ? [{ id: project, root: project, name: basename(project) }]
          : [],
      next_offset: null,
    }),
  ),
  localTool(
    "get_project_sdk",
    "Read TypeScript declarations and the functions supplied by the project's selected package versions.",
    z.strictObject({}),
    projectSdk,
  ),
  localTool(
    "validate_code",
    "Type-check a fresh TypeScript cell against the project's SDK without executing it.",
    z.strictObject({
      source,
      input_schema: z.record(z.string(), z.json()).optional(),
      output_schema: z.record(z.string(), z.json()).optional(),
    }),
    async (project, args) => {
      schema(args.input_schema);
      schema(args.output_schema);
      const sdk = await projectSdk(project);
      const runtime = await loadHeadlessRuntime();
      return {
        ...runtime.validateCell(sourceText(args.source), sdk),
        declarations: sdk.declarations,
      };
    },
  ),
  localTool(
    "execute_code",
    "Execute one TypeScript cell with the project's pinned packages. Returns the completed cell, its run ID and events.",
    z.strictObject({ source, inputs }),
    async (project, args) => {
      const runtime = await loadHeadlessRuntime();
      const reply = await runtime.executeCode(project, {
        source: sourceText(args.source),
        inputs: args.inputs,
        packages: await readPackagePins(project),
      });
      return {
        ...reply,
        id: reply.cell.runId,
        passed: reply.cell.status === "succeeded",
      };
    },
  ),
];
