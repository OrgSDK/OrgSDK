import { compileCell } from "../sessions/compiler";
import type { HeadlessSdk } from "./contracts";

export function validateCell(
  source: string,
  sdk: HeadlessSdk & { declarations: string },
) {
  const functions = sdk.plugins.flatMap((plugin) =>
    plugin.tools.map((tool) => `${plugin.namespace}.${tool.name}`),
  );
  const { diagnostics } = compileCell([], source, functions, sdk.declarations);
  return { valid: diagnostics.length === 0, diagnostics };
}
