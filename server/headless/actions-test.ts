import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { actionBody } from "../../runtime/src/action-execution";
import { loadHeadlessRuntime } from "./runtime";
import type { ActionContent } from "./actions-store";

const report = z.object({
  passed: z.boolean(),
  validation: z.object({
    diagnostics: z.array(
      z.object({
        line: z.number(),
        column: z.number(),
        code: z.union([z.number(), z.string()]),
        message: z.string(),
      }),
    ),
  }),
  cases: z.array(z.record(z.string(), z.json())),
});

export async function testContent(content: ActionContent) {
  const { sdkForPins } = await loadHeadlessRuntime();
  const input = JSON.stringify({
    operation: "test",
    source: actionBody(content.source, content.execution),
    sdk: sdkForPins(content.packages),
    test_suite: { cases: content.cases },
    output_schema: content.output_schema,
  });
  const scratch = await mkdtemp(join(tmpdir(), "orgsdk-action-test-"));
  try {
    const worker = fileURLToPath(
      new URL(
        import.meta.url.endsWith(".ts")
          ? "../../runtime/src/isolated-worker.ts"
          : "../runtime/isolated-worker.js",
        import.meta.url,
      ),
    );
    const args = process.versions.bun ? ["--no-env-file", worker] : [worker];
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        process.execPath,
        args,
        {
          cwd: scratch,
          env: { HOME: scratch, PATH: process.env.PATH },
          timeout: 300_000,
          killSignal: "SIGKILL",
          maxBuffer: 1_000_000,
        },
        (error, out, stderr) => {
          process.off("exit", stopWorker);
          if (error) {
            reject(
              new Error(
                stderr.trim() || `Action test worker stopped: ${error.message}`,
              ),
            );
            return;
          }
          resolve(out);
        },
      );
      const stopWorker = () => {
        child.kill("SIGKILL");
        rmSync(scratch, { recursive: true, force: true });
      };
      process.once("exit", stopWorker);
      child.stdin?.on("error", () => {});
      child.stdin?.end(input);
    });
    const { passed, validation, cases } = report.parse(JSON.parse(stdout));
    return { passed, diagnostics: validation.diagnostics, cases };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
