import { supportsShellPolicy } from "../plugins/shell-policy";
import { mcpSnapshot } from "../mcp/connections";
import type { JsonObject } from "../db/types";
import { type ServiceContext } from "../application";
import { pluginQueries } from "../plugins/queries";
import { projectsRepository } from "../repositories/projects";
import { object } from "../shared/contracts";
import { digest } from "../shared/security";
import { pluginNamespace } from "./plugin-namespace";
export function projectConfiguration(ctx: ServiceContext, projectId: string) {
  const project = projectsRepository(ctx).find(projectId);
  const resources = {
    tables: { read: project.readableTables, write: project.writableTables },
    documents: {
      read: project.readableDocuments,
      write: project.writableDocuments,
    },
  };
  const installed = pluginQueries(
    ctx.db,
    project.workspaceId,
  ).listEnabledForProject(projectId);
  const sdkRevision = installed.some((plugin) => plugin.distribution === "mcp")
    ? 4
    : 3;
  const plugins = installed.map((plugin) => ({
    slug: plugin.slug,
    version: plugin.version,
    source: plugin.source,
    digest: plugin.digest,
    credential_id: plugin.credentialId,
    credential_provider: plugin.releaseMetadata?.auth?.provider ?? null,
    distribution: plugin.distribution,
    configuration: plugin.configuration,
    package_url: plugin.packageUrl,
    contract_version: 1,
    ...(supportsShellPolicy(plugin) ? { shell_policy_id: plugin.id } : {}),
    ...(plugin.distribution === "mcp"
      ? { mcp: mcpSnapshot(ctx, plugin.id) }
      : {}),
  }));
  const revision = digest(
    JSON.stringify({ sdk_revision: sdkRevision, plugins, resources }),
  );
  return { project, resources, installed, sdkRevision, plugins, revision };
}

export function projectSnapshot(
  ctx: ServiceContext,
  projectId: string,
  operation = "code",
) {
  const { project, resources, installed, sdkRevision, plugins, revision } =
    projectConfiguration(ctx, projectId);
  const restricted = operation === "validate" || operation === "test";
  const selected = {
    id: project.id,
    name: project.name,
    instructions: "",
    model: "",
    credential_id: null,
    plugins,
    resources,
    documents: [],
  };
  const namespaces = installed.map((plugin) => pluginNamespace(plugin.slug));
  const sdkPlugins = installed.map((plugin, pluginIndex) => {
    const namespace = namespaces[pluginIndex];
    const available =
      !!namespace &&
      namespaces.filter(
        (candidateNamespace) => candidateNamespace === namespace,
      ).length === 1;
    const remote = plugins[pluginIndex]?.mcp;
    const tools: unknown[] | null = remote
      ? remote.tools.map((tool) => ({
          name: tool.alias,
          description: tool.description ?? "",
          parameters: [],
          calling: "named",
          inputSchema: tool.inputSchema,
          outputSchema: tool.outputSchema ?? null,
          remote_name: tool.name,
          returnType: "unknown",
        }))
      : plugin.distribution === "external" &&
          Array.isArray(plugin.releaseMetadata?.tools)
        ? plugin.releaseMetadata.tools
        : null;
    return {
      namespace: available ? namespace : null,
      available,
      slug: plugin.slug,
      version: plugin.version,
      digest: plugin.digest,
      ...(remote ? { kind: "mcp" } : {}),
      metadata_complete:
        !!available &&
        !!tools &&
        tools.every(
          (tool: unknown) =>
            object(tool) &&
            typeof tool.name === "string" &&
            /^[a-z][a-zA-Z0-9]*$/.test(tool.name) &&
            Array.isArray(tool.parameters) &&
            tool.parameters.every(
              (parameter: unknown) =>
                object(parameter) &&
                typeof parameter.name === "string" &&
                typeof parameter.type === "string",
            ),
        ),
      tools:
        available && tools
          ? tools
              .filter(
                (value): value is JsonObject =>
                  object(value) &&
                  typeof value.name === "string" &&
                  value.name.length > 0,
              )
              .map((tool) => {
                const contract: JsonObject = { ...tool, calling: "named" };
                return Object.fromEntries(
                  Object.entries(contract).filter(([key]) =>
                    [
                      "name",
                      "description",
                      "parameters",
                      "returns",
                      "returnType",
                      "calling",
                      "inputSchema",
                      "outputSchema",
                      "remote_name",
                    ].includes(key),
                  ),
                );
              })
          : null,
    };
  });
  const sdk = {
    project: project.id,
    protocol_version: sdkRevision === 4 ? 4 : 2,
    sdk_revision: sdkRevision,
    configuration_revision: revision,
    resources,
    plugins: sdkPlugins,
    limits: {
      source_utf8_bytes: 200000,
      inputs_json_utf8_bytes: 200000,
      result_json_limit: 1000000,
      event_count: 200,
      string_chars: 4096,
      value_bytes: 16384,
      queue_bytes: 262144,
      idle_timeout_ms: 300000,
      events_page_size: 100,
      file_utf8_bytes: 200000,
      files_page_size: 100,
      files_scan_entries: 10000,
      file_path_utf8_bytes: 4096,
      data_json_utf8_bytes: 200000,
      data_page_size: 100,
    },
    builtins: [
      "defineParams<T>(schema: z.ZodType<T>): T",
      "requestApproval(prompt: string): Promise<boolean>",
      "saveArtifact(name: string, content: string): Promise<unknown>",
      "readFile(path: string): Promise<string>",
      "writeFile(path: string, content: string): Promise<{path: string; bytes: number}>",
      "listFiles(path?: string, offset?: number, limit?: number): Promise<unknown>",
      "removeFile(path: string): Promise<void>",
      "listTables(offset?: number, limit?: number): Promise<unknown>",
      "getTable(tableId: string): Promise<unknown>",
      "listTableRows(tableId: string, offset?: number, limit?: number): Promise<unknown>",
      "writeTableRow(tableId: string, tableRevision: number, values: object, rowId?: string, revision?: number): Promise<unknown>",
      "deleteTableRow(tableId: string, rowId: string, revision: number): Promise<unknown>",
      "listDocuments(offset?: number, limit?: number): Promise<unknown>",
      "readDocument(documentId: string): Promise<unknown>",
      "writeDocument(documentId: string, title: string, content: string): Promise<unknown>",
      "console.log(...values: unknown[]): void",
      "console.warn(...values: unknown[]): void",
      "console.error(...values: unknown[]): void",
    ],
    notes:
      "Plugin metadata is pinned and read without executing plugin code. Missing metadata is unknown; do not infer signatures. Plugin functions are called through their namespace. Return explicitly. Files are UTF-8 text inside the project workspace and require a Linux executor. Table and document operations require explicit project resource grants; write grants include read access. Schema and grant management stay outside execution.",
    example: `// Give this action a number in the "value" input.
const { value } = defineParams(z.object({ value: z.number() }));

// An input of 4 returns 5.
return value + 1;`,
  };
  const runAgent = restricted
    ? {
        ...selected,
        plugins: [],
        resources: {
          tables: { read: [], write: [] },
          documents: { read: [], write: [] },
        },
      }
    : selected;
  return {
    agents: [runAgent],
    root_agent_id: project.id,
    sdk_revision: sdkRevision,
    configuration_revision: revision,
    sdk,
  };
}
