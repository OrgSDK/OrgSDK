import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { HeadlessCode } from "../../runtime/src/headless/contracts";
import { actionBody } from "../../runtime/src/action-execution";
import { loadHeadlessRuntime } from "./runtime";
import { jsonValue, sourceText, validateContract } from "../shared/contracts";
import {
  definitionSchema,
  latest,
  listNames,
  normalizedCases,
  publishVersion,
  readVersion,
  type ActionContent,
} from "./actions-store";
import { testContent } from "./actions-test";
import { readPackagePins, type PackagePin } from "./packages";

export const inspectAction = readVersion;

export async function saveAction(project: string, definitionPath: string) {
  const definition = definitionSchema.parse(
    JSON.parse(await readFile(definitionPath, "utf8")),
  );
  const source = sourceText(
    await readFile(resolve(dirname(definitionPath), definition.source), "utf8"),
  );
  return saveActionSource(project, { ...definition, source });
}

export async function saveActionSource(
  project: string,
  input: unknown,
  pins?: PackagePin[],
  promotion?: ActionContent["promotion"],
) {
  const definition = definitionSchema.parse(input);
  const content: ActionContent = {
    ...definition,
    format: 1,
    source: sourceText(definition.source),
    ...(promotion && { promotion }),
    packages: pins ?? (await readPackagePins(project)),
    cases: normalizedCases(definition),
  };
  const tests = await testContent(content);
  if (!tests.passed) {
    throw new Error(
      `Action was not saved. Isolated tests failed: ${JSON.stringify(tests)}`,
    );
  }
  return { ...(await publishVersion(project, content)), tests };
}

export async function searchActions(project: string, query = "") {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = [];
  for (const name of await listNames(project)) {
    const version = await latest(project, name);
    if (!version) {
      continue;
    }
    const {
      reference,
      description,
      digest,
      input_schema,
      output_schema,
      execution,
    } = await readVersion(project, `${name}@${version}`);
    const text = `${name} ${description}`.toLowerCase();
    if (terms.every((term) => text.includes(term))) {
      matches.push({
        reference,
        name,
        description,
        digest,
        input_schema,
        output_schema,
        execution,
      });
    }
  }
  return matches;
}

export async function testAction(project: string, reference: string) {
  const version = await readVersion(project, reference);
  return { reference, digest: version.digest, ...(await testContent(version)) };
}

export async function runAction(
  project: string,
  reference: string,
  inputs: unknown,
  session?: string,
  controls?: Pick<
    HeadlessCode,
    "cellId" | "generation" | "expectedSequence" | "after"
  >,
) {
  const version = await readVersion(project, reference);
  const parameters = jsonValue(inputs, "Inputs");
  validateContract(version.input_schema, parameters);
  if (
    (session && version.execution.mode === "standalone") ||
    (!session && version.execution.mode === "session-only")
  ) {
    throw new Error(
      `${reference} has execution mode ${version.execution.mode}. ${session ? "Omit" : "Supply"} a named session.`,
    );
  }
  const { executeCode } = await loadHeadlessRuntime();
  const reply = await executeCode(project, {
    source: version.source,
    actionVersionId: `${reference}:${version.digest}`,
    executionSource: `return await (async () => {\n${actionBody(version.source, version.execution)}\n})();`,
    inputs: parameters,
    outputSchema: version.output_schema,
    packages: version.packages,
    ...(session ? { session, ...controls } : {}),
  });
  return {
    id: reply.cell.runId,
    reference,
    digest: version.digest,
    passed: reply.cell.status === "succeeded",
    result: reply.cell.result,
    ...reply,
  };
}
