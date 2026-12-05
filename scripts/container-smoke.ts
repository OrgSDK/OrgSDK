import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import {
  api,
  availablePort,
  command,
  runSchema,
  waitForRun,
} from "./distribution-fixture.ts";

const image = z.string().min(1).parse(process.argv[2]);
const identifier = `orgsdk-acceptance-${randomUUID()}`;
const volume = `${identifier}-data`;
const port = await availablePort();
const origin = `http://127.0.0.1:${port}`;
const docker = (...args: string[]) =>
  command("docker", args, process.cwd()).success();
await docker("info"); // Missing engine is a failure, never a skipped acceptance test.
let created = false;
let volumeCreated = false;

async function start() {
  await docker(
    "create",
    "--name",
    identifier,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--publish",
    `127.0.0.1:${port}:8080`,
    "--mount",
    `type=volume,source=${volume},target=/var/lib/orgsdk`,
    "--env",
    "PLUGIN_MARKETPLACE_URL=",
    "--env",
    "PLUGIN_CATALOG_URL=",
    image,
  );
  created = true;
  await docker("start", identifier);
  const deadline = Date.now() + 50_000;
  while (Date.now() < deadline) {
    try {
      const health = await fetch(`${origin}/trpc/system.health`, {
        signal: AbortSignal.timeout(1000),
      });
      if (health.ok) {
        await docker(
          "exec",
          identifier,
          "/usr/local/bin/orgsdk",
          "healthcheck",
        );
        return;
      }
    } catch {
      // Docker is starting the supervised platform and HTTP executor manager.
    }
    await sleep(250);
  }
  throw new Error("Container did not become healthy within 50 seconds.");
}

try {
  const configuration: unknown = JSON.parse(
    await docker("image", "inspect", image, "--format", "{{json .Config}}"),
  );
  assert.equal(
    z.object({ User: z.string() }).parse(configuration).User,
    "orgsdk",
  );
  await docker("volume", "create", volume);
  volumeCreated = true;
  await start();
  const mounts: unknown = JSON.parse(
    await docker("inspect", identifier, "--format", "{{json .Mounts}}"),
  );
  for (const mount of z
    .array(z.object({ Destination: z.string() }))
    .parse(mounts)) {
    assert(!mount.Destination.includes("docker.sock"));
  }
  for (const path of ["/", "/setup/", "/monaco/vs/editor/editor.main.js"]) {
    const response = await fetch(`${origin}${path}`);
    assert.equal(response.status, 200, path);
    assert((await response.arrayBuffer()).byteLength > 100);
  }
  const denied = await fetch(`${origin}/trpc/projects.list`);
  assert.equal(denied.status, 401, "Fresh installations deny protected data");
  let rpc = api(origin);
  await rpc("auth.setupStatus");
  const password = "A-strong-container-test-password-123";
  await rpc(
    "auth.setup",
    {
      domain: "127.0.0.1",
      workspace_name: "Container acceptance",
      username: "container-owner",
      email: "owner@example.test",
      password1: password,
      password2: password,
      project_name: "Persistent project",
    },
    true,
  );
  await rpc("auth.login", { email: "owner@example.test", password }, true);
  const unauthenticated = await fetch(`${origin}/trpc/projects.list`);
  assert.equal(unauthenticated.status, 401);
  const mcp = await fetch(`${origin}/mcp/`);
  assert.equal(mcp.status, 401);
  const project = z
    .object({ results: z.array(z.object({ id: z.string() })) })
    .parse(await rpc("projects.list")).results[0];
  assert(project);
  const projectId = project.id;
  async function execute(source: string) {
    const run = runSchema.parse(
      await rpc(
        "runs.create",
        {
          project: projectId,
          operation: "code",
          source,
          inputs: {},
          idempotency_key: randomUUID(),
        },
        true,
      ),
    );
    return waitForRun(rpc, run.id);
  }
  assert.deepEqual(
    (
      await execute(
        'await writeFile("container-proof.txt", "persistent execution"); return 42;',
      )
    ).output,
    { result: 42 },
  );
  const validation = runSchema.parse(
    await rpc(
      "actions.validateCode",
      {
        project: projectId,
        source: "return 42;",
        idempotency_key: randomUUID(),
      },
      true,
    ),
  );
  await waitForRun(rpc, validation.id);
  const action = z.object({ id: z.string() }).parse(
    await rpc(
      "actions.create",
      {
        project: projectId,
        name: "Container answer",
      },
      true,
    ),
  );
  await rpc(
    "actions.createVersion",
    { id: action.id, source: "return 42;" },
    true,
  );
  await rpc(
    "actions.saveTests",
    {
      id: action.id,
      version: 1,
      cases: [{ name: "answer", inputs: {}, expected: 42 }],
    },
    true,
  );
  const tests = runSchema.parse(
    await rpc(
      "actions.runTests",
      {
        id: action.id,
        version: 1,
        suite_revision: 1,
        idempotency_key: randomUUID(),
      },
      true,
    ),
  );
  await waitForRun(rpc, tests.id);
  const actionRun = runSchema.parse(
    await rpc(
      "runs.create",
      {
        project: projectId,
        operation: "action",
        action: action.id,
        version: 1,
        inputs: {},
        idempotency_key: randomUUID(),
      },
      true,
    ),
  );
  assert.deepEqual((await waitForRun(rpc, actionRun.id)).output, {
    result: 42,
  });
  const keyBefore = await docker(
    "exec",
    identifier,
    "node",
    "-e",
    'process.stdout.write(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync("/var/lib/orgsdk/encryption.key")).digest("hex"))',
  );
  await docker("stop", "--time", "15", identifier);
  const exitCode = (
    await docker("inspect", identifier, "--format", "{{.State.ExitCode}}")
  ).trim();
  assert(["0", "143"].includes(exitCode), `Ungraceful shutdown: ${exitCode}`);
  await docker("rm", identifier);
  created = false;
  await start();
  rpc = api(origin);
  await rpc("auth.setupStatus");
  await rpc("auth.login", { email: "owner@example.test", password }, true);
  assert.deepEqual(
    (await execute('return await readFile("container-proof.txt");')).output,
    { result: "persistent execution" },
  );
  assert.equal(
    await docker(
      "exec",
      identifier,
      "node",
      "-e",
      'process.stdout.write(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync("/var/lib/orgsdk/encryption.key")).digest("hex"))',
    ),
    keyBefore,
  );
  console.log(
    `Container ${image} passed: non-root, socket-free, health, assets, setup, denied access, code, validation, action tests/execution, shutdown and volume persistence across replacement.`,
  );
} catch (error) {
  if (created) {
    console.error(await docker("logs", identifier).catch(String));
  }
  throw error;
} finally {
  if (created) {
    await docker("rm", "--force", identifier);
  }
  if (volumeCreated) {
    await docker("volume", "rm", volume);
  }
}
