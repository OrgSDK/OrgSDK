import { SessionManager } from "../sessions";
import { sdkDeclarations } from "../sdk-declarations";
import { safeDirectory } from "../plugin-store";
import { localPackages, packageRevision } from "./packages";
import type { HeadlessCode, HeadlessPackage } from "./contracts";
import type { protectRecords } from "./privacy";
import type { sessionPaths } from "./paths";

export async function openEnvironment(
  paths: Awaited<ReturnType<typeof sessionPaths>>,
  packages: HeadlessPackage[],
  privacy: ReturnType<typeof protectRecords>,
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
    redact: privacy.redact,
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
  const active = new Map<string, AbortController>();
  return {
    session,
    async cancel(cellId: string) {
      const current = await manager.inspect(session.id, scope);
      const controller = active.get(cellId);
      if (
        !controller ||
        !current.cells.some(
          (cell) => cell.id === cellId && cell.status === "running",
        )
      ) {
        throw new Error("The run is no longer active.");
      }
      controller.abort();
      await manager.inspect(session.id, scope);
    },
    inspect: () => manager.inspect(session.id, scope),
    close: () => manager.close(session.id, scope),
    async execute(code: HeadlessCode, expectedRevision?: string) {
      privacy.check(code);
      if (expectedRevision !== undefined && expectedRevision !== revision) {
        throw new Error(
          "Package pins differ from the open session. Open a fresh session with the required pins.",
        );
      }
      const history = await manager.inspect(session.id, scope);
      const id = code.cellId ?? crypto.randomUUID();
      const controller = active.get(id) ?? new AbortController();
      active.set(id, controller);
      try {
        return await manager.execute(session.id, scope, {
          id,
          ...(code.actionVersionId && {
            actionVersionId: code.actionVersionId,
          }),
          after: code.after,
          signal: controller.signal,
          generation: code.generation ?? history.generation,
          expectedSequence: code.expectedSequence ?? history.cells.length,
          source: code.source,
          executionSource: code.executionSource,
          inputs: code.inputs,
          outputSchema: code.outputSchema,
          declarations,
        });
      } finally {
        active.delete(id);
      }
    },
  };
}
