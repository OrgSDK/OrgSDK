import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { headless } from "./cli";

const previousDirectory = process.cwd();
let project: string;

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "orgsdk-cli-args-"));
  process.chdir(project);
});

afterEach(async () => {
  process.chdir(previousDirectory);
  await rm(project, { force: true, recursive: true });
});

async function invoke(args: string[]) {
  const stdout = spyOn(console, "log").mockImplementation(() => {});
  const stderr = spyOn(console, "error").mockImplementation(() => {});
  try {
    const status = await headless(args);
    return {
      status,
      stdout: stdout.mock.calls.map((args) => String(args[0])).join("\n"),
      stderr: stderr.mock.calls.map((args) => String(args[0])).join("\n"),
    };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

test("invalid or repeated arguments cannot silently switch files, sessions or inputs", async () => {
  const cases: [string[], string][] = [
    [["run", "--file=one.ts", "--file=two.ts"], "--file"],
    [["run", "--session=", "--file=one.ts"], "--session"],
    [["run", "--input={}", "--input", "{}", "--file=one.ts"], "--input"],
    [["run", "--sesion", "review", "--file=one.ts"], "--sesion"],
    [["session", "open", "review", "--action="], "--action"],
    [["package", "updates", ""], "empty"],
    [["action", "search", "   "], "empty"],
    [["action", "run", "demo@1", "--input"], "--input"],
    [["package", "--help", "surprise"], "--help"],
    [["session", "", "--help"], "Unknown session"],
    [["session", "opne", "review"], "opne"],
  ];
  for (const [args, keyword] of cases) {
    const response = await invoke(args);
    expect(response.status).toBe(2);
    expect(response.stdout).toBe("");
    const error = z
      .object({ error: z.string(), usage: z.string() })
      .parse(JSON.parse(response.stderr));
    expect(error.error).toContain(keyword);
    expect(error.usage).toContain("orgsdk ");
  }
});

test("empty code and malformed input are usage errors, and command help is discoverable", async () => {
  await writeFile("empty.ts", "  \n");
  const empty = await invoke(["run", "--file", "empty.ts"]);
  expect(empty.status).toBe(2);
  expect(empty.stderr).toContain("TypeScript");
  const malformed = await invoke([
    "run",
    "--input",
    "[]",
    "--file",
    "missing.ts",
  ]);
  expect(malformed.status).toBe(2);
  expect(malformed.stderr).toContain("--input");
  const help = await invoke(["action", "run", "--help"]);
  expect(help.status).toBe(0);
  expect(help.stdout).toContain("orgsdk action run NAME@VERSION");
  expect(help.stderr).toBe("");
});
