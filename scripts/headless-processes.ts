import assert from "node:assert/strict";
import { readdir, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Only processes launched from this smoke test's unique npm installation qualify.
async function packageWorkers(directory: string) {
  const processes = [];
  for (const pid of await readdir("/proc")) {
    if (!/^\d+$/.test(pid)) {
      continue;
    }
    const command = await readFile(`/proc/${pid}/cmdline`, "utf8").catch(
      () => "",
    );
    const entry = command
      .split("\0")
      .find((arg) => arg.startsWith(directory + "/dist/runtime/"));
    if (entry) {
      processes.push({ pid, entry });
    }
  }
  return processes;
}

export async function checkSessionWorkers(directory: string) {
  const workers = await packageWorkers(directory);
  for (const name of ["owner", "worker-guard", "worker"]) {
    assert(
      workers.some(({ entry }) => entry.endsWith(`/${name}.js`)),
      `Missing session ${name}`,
    );
  }
  const tcp = new Set<string>();
  for (const table of ["tcp", "tcp6"]) {
    const rows = await readFile(join("/proc/net", table), "utf8");
    for (const row of rows.trim().split("\n").slice(1)) {
      const fields = row.trim().split(/\s+/);
      if (fields[3] === "0A" && fields[9]) {
        tcp.add(`socket:[${fields[9]}]`);
      }
    }
  }
  for (const { pid, entry } of workers) {
    const descriptors = `/proc/${pid}/fd`;
    for (const fd of await readdir(descriptors)) {
      const target = await readlink(join(descriptors, fd)).catch(() => "");
      assert(!tcp.has(target), `Session worker ${entry} opened a TCP listener`);
    }
  }
}

export async function checkReleasedWorkers(directory: string) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (!(await packageWorkers(directory)).length) {
      return;
    }
    await sleep(100);
  }
  assert.deepEqual(
    await packageWorkers(directory),
    [],
    "Closing sessions must release every local worker",
  );
}
