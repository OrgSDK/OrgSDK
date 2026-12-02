import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { checkSessionWorkers } from "./headless-processes";
import { promisify } from "node:util";
import { z } from "zod";

const exec = promisify(execFile);

// Exercise the installed entry point in separate processes with a fresh project.
export async function verifyPackagedHeadless(
  cli: string,
  directory: string,
  env: NodeJS.ProcessEnv,
) {
  const cwd = join(directory, "headless-review");
  await mkdir(cwd);
  const run = async (...args: string[]): Promise<unknown> => {
    const { stdout } = await exec(process.execPath, [cli, ...args], {
      cwd,
      env,
      timeout: 60_000,
    });
    return JSON.parse(stdout);
  };
  const definition = {
    name: "double-count",
    description: "Double the supplied item count.",
    source: "double.ts",
    input_schema: {
      type: "object",
      properties: { count: { type: "integer" } },
      required: ["count"],
      additionalProperties: false,
    },
    output_schema: { type: "integer" },
    cases: [{ name: "doubles a count", inputs: { count: 2 }, expected: 4 }],
  };
  await Promise.all([
    writeFile(join(cwd, "definition.json"), JSON.stringify(definition)),
    writeFile(
      join(cwd, "double.ts"),
      "const {count} = defineParams(z.object({count:z.number().int()})); return count * 2;",
    ),
    writeFile(join(cwd, "start.ts"), "const baseline: number = 40;"),
    writeFile(join(cwd, "continue.ts"), "return baseline + 2;"),
    writeFile(
      join(cwd, "image-result.ts"),
      'return {image: "x".repeat(175000)};',
    ),
  ]);

  // Browser screenshots can outgrow a single IPC write. Check the bytes the
  // caller receives through the installed CLI, including its one-off shutdown.
  const image = z
    .object({
      passed: z.literal(true),
      cell: z.object({ result: z.object({ image: z.string() }) }),
    })
    .parse(await run("run", "--file", "image-result.ts"));
  assert.equal(image.cell.result.image, "x".repeat(175000));

  const saved = z
    .object({
      reference: z.literal("double-count@1"),
      tests: z.object({ passed: z.literal(true) }),
    })
    .parse(await run("action", "save", "definition.json"));
  const replay = z.object({
    reference: z.literal(saved.reference),
    passed: z.literal(true),
    result: z.number(),
  });
  const session = "review";
  await run("session", "open", session, "--action", saved.reference);
  try {
    await run("run", "--session", session, "--file", "start.ts");
    const { cell } = z
      .object({ cell: z.object({ result: z.literal(42) }) })
      .parse(await run("run", "--session", session, "--file", "continue.ts"));
    await checkSessionWorkers(dirname(dirname(cli)));
    assert.equal(
      replay.parse(
        await run(
          "action",
          "run",
          saved.reference,
          "--session",
          session,
          "--input",
          JSON.stringify({ count: cell.result }),
        ),
      ).result,
      84,
    );
  } finally {
    await run("session", "close", session);
  }
  assert.equal(
    replay.parse(
      await run("action", "run", saved.reference, "--input", '{"count":5}'),
    ).result,
    10,
  );
  await assert.rejects(
    run("action", "run", saved.reference, "--input", '{"count":"five"}'),
    /action schema/,
  );
  console.log(
    "Packed headless CLI passed isolated action tests, named session reconnection, typed inputs and pinned replay.",
  );
}
