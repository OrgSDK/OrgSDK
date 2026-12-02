import type { HeadlessRuntime } from "../../runtime/src/headless/contracts";

import { verifyExecutionPins } from "./trusted-packages";

export async function loadHeadlessRuntime(): Promise<HeadlessRuntime> {
  const source = import.meta.url.endsWith(".ts");
  const entry = new URL(
    source
      ? "../../runtime/src/headless/index.ts"
      : "../runtime/headless/index.js",
    import.meta.url,
  );
  const runtime = (await import(entry.href)) as HeadlessRuntime;
  return {
    ...runtime,
    async openSession(project, name, pins = []) {
      await verifyExecutionPins(project, pins);
      return runtime.openSession(project, name, pins);
    },
    async executeCode(project, code) {
      await verifyExecutionPins(project, code.packages ?? []);
      return runtime.executeCode(project, code);
    },
  };
}
