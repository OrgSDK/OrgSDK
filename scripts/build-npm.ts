import { cp, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build, type BuildOptions } from "esbuild";
import { writeThirdPartyNotices } from "./third-party-notices";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const options: BuildOptions = {
  bundle: true,
  platform: "node",
  target: "node22.22",
  format: "esm",
  splitting: true,
  packages: "external",
};
// These directories belong to the package build. Remove stale chunks when rebuilding.
for (const directory of ["dist/launcher", "dist/runtime"]) {
  await rm(directory, { recursive: true, force: true });
}
await build({
  ...options,
  entryPoints: {
    headless: "server/headless/cli.ts",
    "project-cli": "server/headless/project-cli.ts",
  },
  outdir: "dist/launcher",
});
// Each process is started by file URL. Keep all entries and their shared chunks
// in one directory so sibling worker URLs resolve in the installed package.
await build({
  ...options,
  entryPoints: {
    index: "runtime/src/headless/index.ts",
    owner: "runtime/src/headless/owner.ts",
    "worker-guard": "runtime/src/sessions/worker-guard.ts",
    worker: "runtime/src/sessions/worker.ts",
    "isolated-worker": "runtime/src/isolated-worker.ts",
    "local-plugin-worker": "runtime/src/local-plugin-worker.ts",
    "session-browser-worker": "runtime/src/session-browser-worker.ts",
  },
  outdir: "dist/runtime",
});
await cp("runtime/PROVENANCE.md", "dist/runtime/PROVENANCE.md");
await writeThirdPartyNotices();
console.log(
  "Built the project CLI, stdio MCP tools and local execution workers.",
);
