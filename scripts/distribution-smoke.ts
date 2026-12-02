import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { verifyPackagedHeadless } from "./distribution-headless";
import { verifyLocalPackage } from "./distribution-package";
import { verifyProjectMcp } from "./distribution-project-mcp";
import { verifyThirdPartyNotices } from "./verify-third-party-notices";
import { checkReleasedWorkers } from "./headless-processes";

const exec = promisify(execFile);
const source = process.argv[2];
assert(source, "Pass a CLI tarball path or @orgsdk/cli@VERSION.");
const packageSpec = source.startsWith("@orgsdk/cli@")
  ? source
  : resolve(source);
const runtime = process.versions.bun ? "bun" : "node";
assert.equal(runtime, process.env.ORGSDK_TEST_RUNTIME ?? runtime);
const directory = await mkdtemp(join(tmpdir(), "orgsdk-npm-acceptance-"));

try {
  const installed = join(directory, "installed");
  const runtimePath = join(directory, `${runtime}-only`);
  await mkdir(runtimePath);
  await symlink(process.execPath, join(runtimePath, runtime));
  await exec(
    "npm",
    [
      "install",
      "--prefix",
      installed,
      "--no-audit",
      "--no-fund",
      "--omit=dev",
      packageSpec,
    ],
    { cwd: directory },
  );
  const pkg = join(installed, "node_modules/@orgsdk/cli");
  const manifest = z
    .object({
      name: z.literal("@orgsdk/cli"),
      version: z.string(),
      dependencies: z.record(z.string(), z.string()),
    })
    .parse(JSON.parse(await readFile(join(pkg, "package.json"), "utf8")));
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), [
    "@modelcontextprotocol/server",
    "ajv",
    "pino",
    "typescript",
    "zod",
  ]);
  assert.deepEqual((await readdir(join(pkg, "dist"))).sort(), [
    "THIRD_PARTY_NOTICES.txt",
    "launcher",
    "runtime",
  ]);
  assert.deepEqual(await readdir(join(pkg, "bin")), ["orgsdk.mjs"]);
  const entries = await readdir(join(pkg, "dist/runtime"));
  assert(
    !entries.some((entry) =>
      /supervisor|register|^cli\.js|^runner\.js/.test(entry),
    ),
  );
  await verifyThirdPartyNotices(join(pkg, "dist/THIRD_PARTY_NOTICES.txt"));
  const cli = join(pkg, "bin/orgsdk.mjs");
  const project = join(directory, "first-project");
  await mkdir(project);
  const env = {
    PATH: runtimePath,
    HOME: directory,
    ORGSDK_DATA_DIR: join(directory, "installation"),
  };
  const options = { cwd: project, env, timeout: 3000 };
  const bare = await exec(process.execPath, [cli], options);
  assert.match(bare.stdout, /orgsdk tool call list_projects/);
  assert.equal(
    bare.stdout,
    (await exec(process.execPath, [cli, "--help"], options)).stdout,
  );
  assert.equal(
    (await exec(process.execPath, [cli, "--version"], options)).stdout.trim(),
    manifest.version,
  );
  assert.deepEqual(await readdir(project), []);
  assert(!(await readdir(directory)).includes("installation"));
  console.log(
    `Installed ${manifest.name}@${manifest.version} from ${packageSpec} with ${runtime} ${process.versions[runtime]}.`,
  );
  await verifyProjectMcp(cli, directory, env);
  await verifyPackagedHeadless(cli, directory, env);
  await verifyLocalPackage(cli, directory, env);
  await checkReleasedWorkers(pkg);
  console.log(
    "Session workers used no TCP listening port and exited on close.",
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
