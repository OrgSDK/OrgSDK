"use client";
import type { Action, Project, ActionVersion } from "../../api/types";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { PageHeader } from "./page-header";
import { useUnsavedChanges } from "./use-unsaved-changes";
import { defaultSchedule } from "../../lib/schedule-timing";
import { SchedulePicker } from "./schedule-picker";
import { useWorkspace } from "./workspace-context";
import { ActionSessionPanel } from "./action-session-panel";
import {
  ActionExecutionContract,
  conditionsText,
  savedExecution,
  parseConditions,
} from "./action-execution-contract";
import { ActionChecks } from "./action-checks";
import { ActionSettings } from "./action-settings";
import { useDiscardConfirmation } from "./discard-dialog";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  Braces,
  CalendarClock,
  Code2,
  Maximize2,
  Minimize2,
  Play,
  Save,
} from "lucide-react";
import { parseActionJSON } from "./action-json";
import { trpc } from "../../api/trpc";
import { loadActions, loadRuns } from "../../api/workspace-queries";
import { errorMessage } from "../../api/result";
import { useWorkspaceQuery } from "../../api/use-workspace-query";
import { ActionPlugins } from "./action-plugins";
import { ActionResults, ActionRunHistory } from "./action-results";
import { ResourceState } from "./resource-state";
import { RunStatus } from "./run-display";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../ui/tabs";
import { Badge } from "../ui/badge";
import { WorkspaceLink } from "./workspace-link";
const Editor = dynamic(
  async () => {
    const editorModule = await import("./action-editor");
    editorModule.configureMonaco();
    return editorModule.default;
  },
  { ssr: false },
);

const initialSource = [
  '// Change "name" in the run inputs to choose who to greet.',
  'const name = actionParams.name ?? "world";',
  "",
  '// With the sample inputs, the result is "Hello, team!".',
  "return `Hello, ${name}!`;",
].join("\n");
function ActionWorkspace({
  projects,
  onDirtyChange,
  selectedId,
  onSelect,
}: {
  projects: Project[];
  onDirtyChange: (isDirty: boolean) => void;
  selectedId: string;
  onSelect: (id: string) => void;
}): ReactNode {
  const { selected: projectId } = useWorkspace();
  const router = useRouter();
  const canDiscardChanges = useDiscardConfirmation();
  const [actions, setActions] = useState<Action[]>([]);
  const [selected, setSelected] = useState<Action | undefined>();
  const [project, setProject] = useState(projectId || (projects[0]?.id ?? ""));
  const [name, setName] = useState("");
  const [source, setSource] = useState(initialSource);
  const [savedSource, setSavedSource] = useState(initialSource);
  const [versions, setVersions] = useState<ActionVersion[]>([]);
  const [versionId, setVersionId] = useState("");
  const initialSchema = '{"type": "object"}';
  const [mode, setMode] =
    useState<ActionVersion["execution"]["mode"]>("standalone");
  const [conditions, setConditions] = useState(conditionsText());
  const [savedConditions, setSavedConditions] = useState(conditionsText());
  const [testsDirty, setTestsDirty] = useState(false);
  const [inputSchema, setInputSchema] = useState(initialSchema);
  const [savedSchema, setSavedSchema] = useState(initialSchema);
  const [outputSchema, setOutputSchema] = useState("{}");
  const [savedOutputSchema, setSavedOutputSchema] = useState("{}");
  const [inputs, setInputs] = useState('{"name": "team"}');
  const [cron, setCron] = useState(defaultSchedule);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [editorTab, setEditorTab] = useState("source");
  const editorLanguage = editorTab === "source" ? "TypeScript" : "JSON";
  const [expanded, setExpanded] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState("");
  const actionId = selected?.id;
  const loadHistory = useCallback(
    async (signal: AbortSignal) => (actionId ? loadRuns(signal) : []),
    [actionId],
  );
  const runQuery = useWorkspaceQuery(loadHistory, actionId ? 5000 : 0);
  const versionIds = new Set(versions.map((version) => version.id));
  const runs = (runQuery.data ?? [])
    .filter(
      (run) =>
        run.action_version !== null && versionIds.has(run.action_version),
    )
    .toSorted((a, b) => b.created_at.localeCompare(a.created_at));
  const lastRun = runs[0];
  const selectedRun = runs.find((run) => run.id === selectedRunId) ?? lastRun;
  const storedExecution = savedExecution(
    versions.find((version) => version.id === versionId),
  );
  const isDirty =
    mode !== storedExecution.mode ||
    conditions !== savedConditions ||
    source !== savedSource ||
    inputSchema !== savedSchema ||
    outputSchema !== savedOutputSchema ||
    (!selected && name !== "");
  const latest = versions[0];
  const savedBadgeVariant = latest ? "success" : "secondary";
  const savedStatus = latest ? "Saved" : "Draft";
  const editStatus = isDirty ? "Unsaved changes" : savedStatus;
  const isHistorical = !!versionId && versionId !== latest?.id;
  const canRunSelected =
    !!selected && selected.enabled && !!versionId && !isDirty;
  const canRun = canRunSelected && storedExecution.mode !== "session-only";
  const scheduleUnavailableReason = (): string => {
    if (storedExecution.mode === "session-only")
      return "Schedules require a version that supports standalone runs.";
    if (!selected || !latest)
      return "Save this action before creating a schedule.";
    if (!selected.enabled)
      return "Enable this action before creating a schedule.";
    return isHistorical
      ? "Choose the latest version before creating a schedule."
      : "Save your changes before creating a schedule.";
  };

  useUnsavedChanges(isDirty || testsDirty, onDirtyChange);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const allActions = await loadActions(controller.signal);
        controller.signal.throwIfAborted();
        const list = allActions.filter(
          (action) => action.project === projectId,
        );
        setActions(list);
        if (selectedId) {
          const action = list.find((item) => item.id === selectedId);
          if (!action)
            throw new Error(
              "This action does not exist or is not available in this workspace.",
            );
          const data = await trpc.actions.versions.query(
            { id: action.id },
            { signal: controller.signal },
          );
          controller.signal.throwIfAborted();
          const ordered = data.toSorted((a, b) => b.number - a.number);
          const version = ordered[0];
          setSelected(action);
          setProject(action.project);
          setName(action.name);
          setVersions(ordered);
          setMode(savedExecution(version).mode);
          setConditions(conditionsText(version?.execution));
          setSavedConditions(conditionsText(version?.execution));
          setVersionId(version?.id ?? "");
          setSource(version?.source ?? initialSource);
          setSavedSource(version?.source ?? initialSource);
          const schema = JSON.stringify(
            version?.input_schema ?? { type: "object" },
          );
          setInputSchema(schema);
          setSavedSchema(schema);
          const output = JSON.stringify(version?.output_schema ?? {});
          setOutputSchema(output);
          setSavedOutputSchema(output);
          setError("");
        }
      } catch (error_) {
        if (!controller.signal.aborted) setLoadError(errorMessage(error_));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [selectedId, projectId, loadAttempt]);
  if (loading)
    return (
      <>
        <PageHeader>
          <strong>Actions</strong>
        </PageHeader>
        <p role="status">Loading actions…</p>
      </>
    );
  if (loadError)
    return (
      <section className="panel space-y-4">
        <h1>Action unavailable</h1>
        <p className="error" role="alert">
          {loadError}
        </p>
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" asChild>
            <WorkspaceLink
              href={`/actions/?project=${encodeURIComponent(projectId)}`}
            >
              Back to actions
            </WorkspaceLink>
          </Button>
          <Button
            onClick={() => {
              setLoadError("");
              setLoading(true);
              setLoadAttempt((previous) => previous + 1);
            }}
          >
            Try again
          </Button>
        </div>
      </section>
    );
  const perform = async (task: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (error_) {
      setError(errorMessage(error_));
    } finally {
      setBusy(false);
    }
  };
  const canDiscard = async (): Promise<boolean> =>
    !(isDirty || testsDirty) || (await canDiscardChanges());
  const resetEditor = (): void => {
    setTestsDirty(false);
    setSelected(undefined);
    setVersions([]);
    setMode("standalone");
    setConditions(conditionsText());
    setSavedConditions(conditionsText());
    setVersionId("");
    setName("");
    setSource(initialSource);
    setSavedSource(initialSource);
    setInputSchema(initialSchema);
    setSavedSchema(initialSchema);
    setOutputSchema("{}");
    setSavedOutputSchema("{}");
    setSelectedRunId("");
    setEditorTab("source");
  };
  const selectAction = async (action?: Action): Promise<void> => {
    if (action || selectedId) {
      onSelect(action?.id ?? "");
      return;
    }
    if (!(await canDiscard())) return;
    resetEditor();
    setError("");
    setNotice("");
  };
  const selectVersion = async (selectedVersionId: string): Promise<void> => {
    if (!(await canDiscard())) return;
    const version = versions.find((item) => item.id === selectedVersionId);
    if (!version) return;
    setTestsDirty(false);
    setMode(savedExecution(version).mode);
    setConditions(conditionsText(version.execution));
    setSavedConditions(conditionsText(version.execution));
    setVersionId(version.id);
    setSource(version.source);
    setSavedSource(version.source);
    const schema = JSON.stringify(version.input_schema);
    setInputSchema(schema);
    setSavedSchema(schema);
    const output = JSON.stringify(version.output_schema);
    setOutputSchema(output);
    setSavedOutputSchema(output);
  };
  const save = async (): Promise<void> => {
    if (testsDirty && !(await canDiscardChanges())) return;
    if (!selected) {
      const current = await trpc.actions.list.query();
      if (
        current.results.some(
          (action) => action.project === project && action.name === name.trim(),
        )
      ) {
        throw new Error(
          "An action with this name already exists in this project. Open that action or choose a different name.",
        );
      }
    }
    const savedResult = await trpc.actions.saveAction.mutate({
      project,
      ...(selected && { action: selected.id }),
      name: name.trim(),
      source,
      ...((latest?.execution !== undefined ||
        mode !== "standalone" ||
        conditions !== conditionsText() ||
        storedExecution.mode !== mode ||
        savedConditions !== conditionsText()) && {
        execution: { mode, ...parseConditions(conditions) },
      }),
      input_schema: parseActionJSON(inputSchema),
      output_schema: parseActionJSON(outputSchema),
    });
    const action =
      selected ?? (await trpc.actions.get.query({ id: savedResult.action }));
    const saved = savedResult.version;
    if (!selected) {
      setSelected(action);
      setActions((previous) => [...previous, action]);
    }
    setTestsDirty(false);
    setVersions((previous) => [
      saved,
      ...previous.filter((version) => version.id !== saved.id),
    ]);
    setSavedConditions(conditions);
    setVersionId(saved.id);
    setSavedSource(source);
    setSavedSchema(inputSchema);
    setSavedOutputSchema(outputSchema);
    setNotice(`Version ${String(saved.number)} saved.`);
    if (selectedId) return;
    const query = new URLSearchParams({ project, action: action.id });
    router.replace(`/actions/?${query.toString()}`);
  };
  const run = async (): Promise<void> => {
    const version = versions.find((item) => item.id === versionId);
    if (!selected || !canRun || !version) return;
    const created = await trpc.runs.create.mutate({
      project,
      action: selected.id,
      operation: "action",
      version: version.number,
      inputs: parseActionJSON(inputs),
      idempotency_key: crypto.randomUUID(),
    });
    setSelectedRunId(created.id);
    await runQuery.refresh();
    setNotice("Run queued. Follow its progress and results below.");
  };
  const jsonEditors: Record<
    string,
    { description: string; label: string; value: string }
  > = {
    schema: {
      description:
        "Define the JSON Schema used to validate this version’s run inputs.",
      label: "Input schema (JSON)",
      value: inputSchema,
    },
    output: {
      description:
        "Define the JSON Schema used to validate this version’s returned output.",
      label: "Output schema (JSON)",
      value: outputSchema,
    },
    inputs: {
      description: "Provide the JSON inputs for your next run or schedule.",
      label: "Run inputs (JSON)",
      value: inputs,
    },
  };
  const actionQuery = selected
    ? new URLSearchParams({ project, action: selected.id }).toString()
    : undefined;
  return (
    <div className="actions-workspace">
      <section className="action-detail" aria-label="Action editor">
        <PageHeader>
          <div className="action-toolbar">
            <h1 className="sr-only">{selected?.name ?? "New action"}</h1>
            <nav className="action-breadcrumb" aria-label="Action navigation">
              <Code2 size={16} aria-hidden="true" />
              <WorkspaceLink
                href={`/actions/?project=${encodeURIComponent(projectId)}`}
              >
                Actions
              </WorkspaceLink>
              <span aria-hidden="true">/</span>
              <Select
                value={selected?.id ?? "new"}
                disabled={busy}
                onValueChange={(value) => {
                  void selectAction(
                    actions.find((action) => action.id === value),
                  );
                }}
              >
                <SelectTrigger
                  aria-label="Choose action"
                  className="action-selector"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">New action</SelectItem>
                  {actions.map((action) => (
                    <SelectItem key={action.id} value={action.id}>
                      {action.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Badge
                role="status"
                variant={isDirty ? "warning" : savedBadgeVariant}
              >
                {editStatus}
              </Badge>
              {selected?.enabled === false ? <Badge>Disabled</Badge> : null}
            </nav>
            <div className="action-header-controls">
              {lastRun ? (
                <div className="action-last-run">
                  <span>Last run</span>
                  <RunStatus status={lastRun.status} />
                  <small>{new Date(lastRun.created_at).toLocaleString()}</small>
                </div>
              ) : null}
              <Button
                variant="outline"
                disabled={
                  busy ||
                  !source.trim() ||
                  (!selected && (!name.trim() || !project))
                }
                onClick={() => {
                  void perform(save);
                }}
              >
                <Save size={15} />{" "}
                {isHistorical ? "Save as new version" : "Save version"}
              </Button>
              <Button
                className="bg-slate-900 text-white hover:bg-slate-800"
                disabled={busy || !canRun}
                onClick={() => {
                  void perform(run);
                }}
              >
                <Play size={15} /> Run selected version
              </Button>
            </div>
          </div>
        </PageHeader>
        {!selected && (
          <p>Save reusable code for your connected MCP client to run.</p>
        )}
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : undefined}
        {notice ? (
          <p className="notice" role="status">
            {notice}
          </p>
        ) : undefined}
        {selected ? undefined : (
          <div className="panel row action-create-fields">
            <label>
              Action name
              <Input
                value={name}
                disabled={busy}
                onChange={(event) => {
                  setName(event.target.value);
                }}
                placeholder="e.g. Daily report"
              />
            </label>
            <label>
              Project
              <Input
                readOnly
                value={
                  projects.find((project) => project.id === projectId)?.name ??
                  "No project selected"
                }
              />
              <small>
                Choose a project in the sidebar before creating an action.
              </small>
            </label>
          </div>
        )}
        {projects.length === 0 ? (
          <p className="notice">
            Create a project from Projects before saving an action.
          </p>
        ) : undefined}
        <ResourceState {...runQuery} />
        <div
          className={`action-content-grid ${expanded ? "is-editor-expanded" : ""}`}
        >
          <div className="action-editor-column">
            <Tabs
              value={editorTab}
              onValueChange={setEditorTab}
              className="source-pane action-source-pane"
            >
              <div className="source-toolbar">
                <TabsList
                  className="action-editor-tabs"
                  aria-label="Action configuration"
                >
                  <TabsTrigger value="source">
                    <span className="typescript-icon" aria-hidden="true">
                      TS
                    </span>
                    action.ts
                  </TabsTrigger>
                  <TabsTrigger value="schema">
                    <Braces size={14} />
                    Input schema
                  </TabsTrigger>
                  <TabsTrigger value="output">
                    <Braces size={14} />
                    Output schema
                  </TabsTrigger>
                  <TabsTrigger value="inputs">
                    <Braces size={14} />
                    Run inputs
                  </TabsTrigger>
                  <TabsTrigger value="execution">Execution</TabsTrigger>
                  <TabsTrigger value="session">Session</TabsTrigger>
                  <TabsTrigger value="schedule">
                    <CalendarClock size={14} />
                    Schedule
                  </TabsTrigger>
                </TabsList>
                <div className="row">
                  {versions.length > 0 ? (
                    <Select
                      value={versionId}
                      disabled={busy}
                      onValueChange={(value) => {
                        void selectVersion(value);
                      }}
                    >
                      <SelectTrigger
                        aria-label="Action version"
                        className="action-version-selector"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {versions.map((version) => (
                          <SelectItem key={version.id} value={version.id}>
                            Version {version.number}
                            {version.id === latest?.id ? " (latest)" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={expanded ? "Collapse editor" : "Expand editor"}
                    aria-pressed={expanded}
                    onClick={() => {
                      setExpanded(!expanded);
                    }}
                  >
                    {expanded ? (
                      <Minimize2 size={15} />
                    ) : (
                      <Maximize2 size={15} />
                    )}
                  </Button>
                </div>
              </div>
              <TabsContent value="source" className="action-source-content">
                <div className="desktop-editor">
                  <Editor
                    value={source}
                    onChange={setSource}
                    readOnly={busy}
                    actionId={`${project}:${selected?.id ?? "new"}:${versionId}`}
                    projectId={project}
                    theme="light"
                    height="100%"
                  />
                </div>
                <div className="mobile-editor">
                  <label>
                    TypeScript source
                    <Textarea
                      className="code"
                      rows={18}
                      spellCheck={false}
                      value={source}
                      readOnly={busy}
                      onChange={(event) => {
                        setSource(event.target.value);
                      }}
                    />
                  </label>
                </div>
              </TabsContent>
              <TabsContent value="execution" className="action-json-editor">
                <ActionExecutionContract
                  mode={mode}
                  conditions={conditions}
                  setMode={setMode}
                  setConditions={setConditions}
                  disabled={busy}
                />
              </TabsContent>
              <TabsContent value="session" className="action-json-editor">
                <ActionSessionPanel
                  project={project}
                  action={selected?.id}
                  version={
                    versions.find((version) => version.id === versionId)?.number
                  }
                  inputs={inputs}
                  canRun={
                    canRunSelected && storedExecution.mode !== "standalone"
                  }
                  onRun={setSelectedRunId}
                />
              </TabsContent>
              <TabsContent value="schedule" className="action-schedule-editor">
                <h3>Schedule action</h3>
                {selected ? (
                  <WorkspaceLink
                    href={`/schedules/?${new URLSearchParams({ project, action: selected.id }).toString()}`}
                  >
                    View saved schedules
                  </WorkspaceLink>
                ) : null}
                <p className="small">
                  Creating a schedule copies the current Run inputs. Scheduled
                  runs use this action’s latest saved version.
                </p>
                {canRun && !isHistorical ? null : (
                  <p className="notice" role="status">
                    {scheduleUnavailableReason()}
                  </p>
                )}
                <SchedulePicker
                  value={cron}
                  onChange={setCron}
                  disabled={busy}
                />
                <Button
                  className="secondary"
                  disabled={busy || !canRun || isHistorical}
                  onClick={() => {
                    void perform(async () => {
                      if (!selected || !canRun) return;
                      await trpc.schedules.create.mutate({
                        action: selected.id,
                        cron,
                        inputs: parseActionJSON(inputs),
                      });
                      setNotice("Schedule created.");
                    });
                  }}
                >
                  Create schedule
                </Button>
              </TabsContent>
              {Object.entries(jsonEditors).map(([value, jsonEditor]) => (
                <TabsContent
                  key={value}
                  value={value}
                  className="action-json-editor"
                >
                  <p className="small">{jsonEditor.description}</p>
                  <label>
                    {jsonEditor.label}
                    <Textarea
                      className="code"
                      spellCheck={false}
                      value={jsonEditor.value}
                      readOnly={busy}
                      onChange={(event) => {
                        if (value === "schema")
                          setInputSchema(event.target.value);
                        else if (value === "output")
                          setOutputSchema(event.target.value);
                        else setInputs(event.target.value);
                      }}
                    />
                  </label>
                </TabsContent>
              ))}
              <footer className="source-footer">
                <span>
                  {editorTab === "schedule" ? "Schedule" : editorLanguage}
                </span>
                <span>
                  {isHistorical
                    ? "Historical version · edits save a new version"
                    : editStatus}
                </span>
              </footer>
            </Tabs>
            <ActionResults run={selectedRun} />
          </div>
          <aside
            className="action-context-column"
            aria-label="Plugins and recent runs"
          >
            <ActionPlugins
              key={project}
              project={projects.find((item) => item.id === project)}
            />
            <section
              className="action-card action-recent-runs"
              aria-label="Recent action runs"
            >
              <div className="action-panel-heading">
                <div className="flex items-center gap-2">
                  <h3>Previous runs</h3>
                  <span className="count">
                    {runs.length} {runs.length === 1 ? "run" : "runs"}
                  </span>
                </div>
                {actionQuery && (
                  <WorkspaceLink
                    className="text-xs"
                    href={`/runs/?${actionQuery}`}
                  >
                    View all runs
                  </WorkspaceLink>
                )}
              </div>
              <ActionRunHistory
                runs={runs}
                selectedId={selectedRun?.id ?? ""}
                onSelect={setSelectedRunId}
              />
            </section>
          </aside>
        </div>
        <ActionChecks
          key={`${project}:${selected?.id ?? "new"}:${versionId}`}
          project={project}
          action={selected}
          version={versions.find((version) => version.id === versionId)}
          source={source}
          inputSchema={inputSchema}
          outputSchema={outputSchema}
          dirty={isDirty}
          onDirtyChange={setTestsDirty}
        />
        {versions.find((version) => version.id === versionId)?.promoted_from ? (
          <p className="small">
            Promoted from run{" "}
            {
              versions.find((version) => version.id === versionId)
                ?.promoted_from
            }
          </p>
        ) : null}

        {isDirty || isHistorical ? (
          <p className="small" role="status">
            {isHistorical
              ? "Running uses the selected saved version. Editing and saving creates a new immutable version."
              : "Save your changes before running or scheduling this action."}
          </p>
        ) : undefined}
        <div className="action-configuration">
          {selected ? (
            <ActionSettings
              key={selected.id}
              action={selected}
              isBusy={busy}
              save={(body) => {
                void perform(async () => {
                  const updated = await trpc.actions.update.mutate({
                    id: selected.id,
                    ...body,
                  });
                  setSelected(updated);
                  setActions((previous) =>
                    previous.map((item) =>
                      item.id === updated.id ? updated : item,
                    ),
                  );
                  setNotice("Action settings saved.");
                });
              }}
            />
          ) : undefined}
        </div>
      </section>
    </div>
  );
}

export function Actions(
  properties: Parameters<typeof ActionWorkspace>[0],
): ReactNode {
  const { selected: projectId } = useWorkspace();
  return (
    <ActionWorkspace
      key={`${projectId}:${properties.selectedId}`}
      {...properties}
    />
  );
}
