import { createHash } from "node:crypto";
import { mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { actionExecutionSchema } from "../../runtime/src/action-execution";
import { canonicalJson } from "../shared/validation";
import { schema, sourceText } from "../shared/contracts";
import { validateCases } from "../shared/action-tests";
import { withProjectDirectory } from "../../runtime/src/project-files";
import { readProjectText } from "./project-text";
import { packagePinSchema } from "./packages";

const slug = z
  .string()
  .max(80)
  .regex(
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
    "Use a lowercase action name such as capture-page.",
  );
const actionFields = {
  name: slug,
  description: z.string().trim().min(1).max(1000),
  input_schema: z.record(z.string(), z.json()).transform(schema),
  output_schema: z.record(z.string(), z.json()).transform(schema),
  execution: actionExecutionSchema.default({
    mode: "either",
    requires: [],
    provides: [],
  }),
  cases: z.array(z.json()),
};
export const definitionSchema = z.strictObject({
  ...actionFields,
  source: z.string().min(1),
});
const manifestSchema = z.strictObject({
  ...actionFields,
  format: z.literal(1),
  promotion: z
    .strictObject({
      run_id: z.uuid(),
      source_digest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  packages: z.array(packagePinSchema),
});
type Manifest = z.output<typeof manifestSchema>;
export type ActionContent = Omit<Manifest, "digest"> & { source: string };
function digest(content: ActionContent) {
  return createHash("sha256").update(canonicalJson(content)).digest("hex");
}
const actionsDirectory = "orgsdk/actions";

function pathError(error: unknown, ...codes: string[]) {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    codes.includes(error.code)
  );
}
async function subdirectories(project: string, path: string) {
  try {
    return (
      await withProjectDirectory(project, path, false, (directory) =>
        readdir(directory, { withFileTypes: true }),
      )
    )
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch (error) {
    if (pathError(error, "ENOENT")) {
      return [];
    }
    throw error;
  }
}
export async function listNames(project: string) {
  return (await subdirectories(project, actionsDirectory))
    .filter((name) => slug.safeParse(name).success)
    .sort();
}
export async function latest(project: string, name: string) {
  const entries = await subdirectories(
    project,
    join(actionsDirectory, slug.parse(name)),
  );
  return entries.reduce((maximum, entry) => {
    const number = Number(entry);
    return /^[1-9]\d*$/.test(entry) && Number.isSafeInteger(number)
      ? Math.max(maximum, number)
      : maximum;
  }, 0);
}
export async function readVersion(project: string, reference: string) {
  const parts = /^([^@]+)@([1-9]\d*)$/.exec(reference);
  if (!parts || !Number.isSafeInteger(Number(parts[2]))) {
    throw new Error(
      "Select an exact action version, for example capture-page@1.",
    );
  }
  const name = slug.parse(parts[1]);
  const directory = join(actionsDirectory, name, String(parts[2]));
  let sources: [string, string];
  try {
    sources = await withProjectDirectory(project, directory, false, (root) =>
      Promise.all([
        readProjectText(join(root, "action.json")),
        readProjectText(join(root, "action.ts")),
      ]),
    );
  } catch (error) {
    if (pathError(error, "ENOENT")) {
      throw new Error(
        `Action version ${reference} was not found or is incomplete.`,
      );
    }
    throw error;
  }
  const { digest: checksum, ...manifest } = manifestSchema.parse(
    JSON.parse(sources[0]),
  );
  const content = { ...manifest, source: sourceText(sources[1]) };
  if (manifest.name !== name || digest(content) !== checksum) {
    throw new Error(`Action version ${reference} failed its integrity check.`);
  }
  return { ...content, reference, digest: checksum };
}

export async function publishVersion(project: string, content: ActionContent) {
  const action = join(actionsDirectory, slug.parse(content.name));
  return withProjectDirectory(project, action, true, async (directory) => {
    const staging = await mkdtemp(join(directory, ".save-"));
    try {
      const checksum = digest(content);
      const { source, ...manifest } = content;
      await Promise.all([
        writeFile(
          join(staging, "action.json"),
          JSON.stringify({ ...manifest, digest: checksum }, null, 2) + "\n",
        ),
        writeFile(join(staging, "action.ts"), source),
      ]);
      for (;;) {
        const previous = await latest(project, content.name);
        if (previous) {
          const last = await readVersion(
            project,
            `${content.name}@${previous}`,
          );
          if (last.digest === checksum) {
            return { reference: last.reference, digest: checksum };
          }
        }
        const version = previous + 1;
        if (!Number.isSafeInteger(version)) {
          throw new Error("Action version limit reached.");
        }
        try {
          await rename(staging, join(directory, String(version)));
          return { reference: `${content.name}@${version}`, digest: checksum };
        } catch (error) {
          if (!pathError(error, "EEXIST", "ENOTEMPTY")) {
            throw error;
          }
        }
      }
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  });
}

export function normalizedCases(
  content: Pick<ActionContent, "input_schema" | "output_schema" | "cases">,
) {
  return validateCases(
    { inputSchema: content.input_schema, outputSchema: content.output_schema },
    content.cases,
  );
}
