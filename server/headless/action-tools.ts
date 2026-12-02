import { z } from "zod";
import { casesSchema } from "../shared/action-tests";
import { definitionSchema } from "./actions-store";
import {
  inspectAction,
  runAction,
  saveActionSource,
  searchActions,
  testAction,
} from "./actions";
import { localTool } from "./local-tool";
import { readPackagePins } from "./packages";
import { loadHeadlessRuntime } from "./runtime";

const { name, description, execution } = definitionSchema.shape;
const object = z.record(z.string(), z.json());
const version = z.int().positive();
const selected = { action: name, version };
const reference = (args: { action: string; version: number }) =>
  `${args.action}@${args.version}`;
const definition = {
  name,
  description,
  source: z.string().min(1).max(200_000),
  input_schema: object,
  output_schema: object,
  execution,
  cases: casesSchema,
};
const inputs = object.default({});
const suiteRevision = z.literal(1).optional();

function savedVersion(result: Awaited<ReturnType<typeof saveActionSource>>) {
  const [action, number] = result.reference.split("@");
  return { ...result, action, version: Number(number), suite_revision: 1 };
}

export const actionTools = [
  localTool(
    "list_actions",
    "Find the latest tested version of each action by name or purpose.",
    z.strictObject({
      query: z.string().max(200).optional(),
      offset: z.int().nonnegative().default(0),
      limit: z.int().min(1).max(100).default(100),
    }),
    async (project, { query, offset, limit }) =>
      (await searchActions(project, query))
        .slice(offset, offset + limit)
        .map((item) => ({
          ...item,
          action: item.name,
          version: Number(item.reference.split("@")[1]),
        })),
  ),
  localTool(
    "get_action",
    "Read the exact action version, including source, schemas, tests and package pins.",
    z.strictObject(selected),
    async (project, args) => {
      const data = await inspectAction(project, reference(args));
      return {
        action: {
          id: data.name,
          name: data.name,
          description: data.description,
        },
        version: { ...data, version: args.version },
      };
    },
  ),
  localTool(
    "save_action",
    "Validate and test inline TypeScript, then save an immutable version in orgsdk/actions. Use the same name for a correction.",
    z.strictObject(definition),
    async (project, args) =>
      savedVersion(await saveActionSource(project, args)),
  ),
  localTool(
    "promote_run",
    "Save a tested action from a successful cell in this project. Supply distilled source to parameterize the observed steps, or omit source to use the recorded cell. Use synthetic test inputs and expected results.",
    z.strictObject({
      ...definition,
      id: z.uuid(),
      source: definition.source.optional(),
    }),
    async (project, { id, ...args }) => {
      const runtime = await loadHeadlessRuntime();
      const run = await runtime.getRun(project, id);
      if (run.cell.status !== "succeeded") {
        throw new Error("Select a successful cell before promoting its code.");
      }
      const pins = await readPackagePins(project);
      if (run.configurationRevision !== runtime.packageRevision(pins)) {
        throw new Error(
          "Project package pins have changed since this cell ran. Restore its pins or run the selected steps again.",
        );
      }
      return savedVersion(
        await saveActionSource(
          project,
          { ...args, source: args.source ?? run.cell.source },
          pins,
          {
            run_id: id,
            source_digest: run.cell.sourceDigest,
          },
        ),
      );
    },
  ),
  localTool(
    "save_tests",
    "Replace the cases from an exact action version, run them in isolation, and save the tested result as an immutable version.",
    z.strictObject({ ...selected, cases: casesSchema }),
    async (project, args) => {
      const saved = await inspectAction(project, reference(args));
      const {
        name: actionName,
        description,
        source,
        input_schema,
        output_schema,
        execution,
      } = saved;
      return savedVersion(
        await saveActionSource(
          project,
          {
            name: actionName,
            description,
            source,
            input_schema,
            output_schema,
            execution,
            cases: args.cases,
          },
          saved.packages,
          saved.promotion,
        ),
      );
    },
  ),
  localTool(
    "get_tests",
    "Read the isolated test cases saved with an exact action version.",
    z.strictObject({ ...selected, suite_revision: suiteRevision }),
    async (project, args) => {
      const saved = await inspectAction(project, reference(args));
      return {
        ...args,
        reference: saved.reference,
        digest: saved.digest,
        suite_revision: 1,
        cases: saved.cases,
      };
    },
  ),
  localTool(
    "run_tests",
    "Test an exact saved action version in an isolated worker using its pinned package declarations.",
    z.strictObject({ ...selected, suite_revision: suiteRevision }),
    async (project, args) => ({
      ...(await testAction(project, reference(args))),
      action: args.action,
      version: args.version,
      suite_revision: 1,
    }),
  ),
  localTool(
    "run_action",
    "Replay an exact action version with its saved package pins and return the result and run evidence.",
    z.strictObject({ ...selected, inputs }),
    async (project, args) => runAction(project, reference(args), args.inputs),
  ),
  localTool(
    "run_action_in_session",
    "Run an exact action version against the live bindings in a named session. The session must use matching package pins.",
    z.strictObject({
      ...selected,
      session_id: z.string().min(1).max(64),
      inputs,
      cell_id: z.uuid().optional(),
      generation: z.int().positive().optional(),
      expected_sequence: z.int().nonnegative().optional(),
      after: z.int().nonnegative().optional(),
    }),
    async (project, args) =>
      runAction(project, reference(args), args.inputs, args.session_id, {
        cellId: args.cell_id,
        generation: args.generation,
        expectedSequence: args.expected_sequence,
        after: args.after,
      }),
  ),
];
