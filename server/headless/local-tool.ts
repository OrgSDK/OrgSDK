import { resolve } from "node:path";
import { z } from "zod";
import { keyedTools, runOnce } from "./tool-receipts";

export class InvalidToolArguments extends Error {}

const projectArgument = z
  .string()
  .min(1)
  .optional()
  .describe(
    "Optional assertion of the connected project root returned by list_projects.",
  );
const key = z
  .string()
  .min(1)
  .max(200)
  .refine((value) => Boolean(value.trim()) && !value.includes("\0"))
  .optional()
  .describe(
    "Optional project-scoped retry key. Reuse the same key with identical arguments to retrieve the original receipt.",
  );
const argumentsObject = z.looseObject({
  project: projectArgument,
  idempotency_key: key,
});
const toolInputSchema = z.looseObject({
  type: z.literal("object"),
  properties: z.record(z.string(), z.json()),
  required: z.array(z.string()).optional(),
});

export function localTool<Schema extends z.ZodObject, Result>(
  name: string,
  description: string,
  schema: Schema,
  operation: (project: string, args: z.output<Schema>) => Promise<Result>,
) {
  const keyed = keyedTools.has(name);
  const jsonSchema = z.toJSONSchema(
    schema.extend({
      project: projectArgument,
      ...(keyed ? { idempotency_key: key } : {}),
    }),
    { io: "input", target: "draft-7" },
  );
  return {
    name,
    description,
    inputSchema: toolInputSchema.parse(jsonSchema),
    async call(project: string, args: unknown) {
      const input = argumentsObject.safeParse(args);
      if (!input.success) {
        throw new InvalidToolArguments(
          "Supply a JSON object. If project is present, it must name the connected project root.",
        );
      }
      const {
        project: requested,
        idempotency_key: requestKey,
        ...fields
      } = input.data;
      if (requestKey !== undefined && !keyed) {
        throw new InvalidToolArguments(
          "This tool does not support an idempotency key.",
        );
      }
      if (requested !== undefined && resolve(project, requested) !== project) {
        throw new InvalidToolArguments(
          "The requested project differs from this connection's root. Start a new connection with --project.",
        );
      }
      const parsed = schema.safeParse(fields);
      if (!parsed.success) {
        const issues = parsed.error.issues.map(
          (issue) => issue.path.join(".") || "arguments",
        );
        throw new InvalidToolArguments(
          `Invalid arguments for ${name}. Check ${[...new Set(issues)].join(", ")} against the tool schema.`,
        );
      }
      const execute = () => operation(project, parsed.data);
      if (requestKey !== undefined) {
        return runOnce(project, name, requestKey, parsed.data, execute);
      }
      return execute();
    },
  };
}
