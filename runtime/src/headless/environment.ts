import { SessionManager } from "../sessions";
import { sdkDeclarations } from "../sdk-declarations";
import { safeDirectory } from "../plugin-store";
import { localPackages, packageRevision } from "./packages";
import type { HeadlessCode, HeadlessPackage } from "./contracts";
import type { sessionPaths } from "./paths";

export async function openEnvironment(
  paths: Awaited<ReturnType<typeof sessionPaths>>,
  packages: HeadlessPackage[],
  onEnd?: () => void,
) {
  const plugins = localPackages(packages, paths.runner, paths.workspace);
  const revision = packageRevision(packages);
  const scope = {
    workspaceId: "local",
    projectId: paths.projectId,
    ownerId: paths.ownerId,
  };
  const manager = new SessionManager({
    mode: "host",
    keepAliveUntilClose: true,
    historyDirectory: paths.history,
    functions: plugins.functions,
    onGenerationEnd: async () => {
      onEnd?.();
      await plugins.close();
    },
  });
  await safeDirectory(paths.runner);
  await safeDirectory(paths.workspace);
  const declarations = sdkDeclarations(
    plugins.sdk,
    new Set(plugins.sdk.plugins.map((plugin) => plugin.namespace)),
  );
  const session = await manager.open({
    ...scope,
    configurationRevision: revision,
    workspaceDirectory: paths.workspace,
  });
  return {
    session,
    inspect: () => manager.inspect(session.id, scope),
    close: () => manager.close(session.id, scope),
    async execute(code: HeadlessCode, expectedRevision?: string) {
      if (expectedRevision !== undefined && expectedRevision !== revision) {
        throw new Error(
          "Package pins differ from the open session. Open a fresh session with the required pins.",
        );
      }
      const history = await manager.inspect(session.id, scope);
      return manager.execute(session.id, scope, {
        id: crypto.randomUUID(),
        generation: history.generation,
        expectedSequence: history.cells.length,
        source: code.source,
        executionSource: code.executionSource,
        inputs: code.inputs,
        outputSchema: code.outputSchema,
        declarations,
      });
    },
  };
}
