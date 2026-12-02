import type {
  CellReply,
  CellRecord,
  SessionEvent,
  SessionHistory,
} from "../sessions/types";

/** Published fields consumed by the local runtime. Extra catalogue metadata stays with the project lock. */
export interface HeadlessPackage {
  slug: string;
  version: string;
  digest: string;
  package_url: string;
  distribution: "external";
  contract_version: 1;
  auth: { type?: string | undefined };
  tools: Record<string, unknown>[];
}

export interface HeadlessCode {
  source: string;
  session?: string | undefined;
  cellId?: string | undefined;
  generation?: number | undefined;
  expectedSequence?: number | undefined;
  after?: number | undefined;
  actionVersionId?: string | undefined;
  inputs?: Record<string, unknown> | undefined;
  executionSource?: string | undefined;
  outputSchema?: Record<string, unknown> | undefined;
  packages?: HeadlessPackage[] | undefined;
}

export interface HeadlessSdk {
  plugins: {
    slug: string;
    namespace: string;
    available: boolean;
    metadata_complete: boolean;
    tools: (Record<string, unknown> & { name: string; calling: "named" })[];
  }[];
}

export interface HeadlessRun {
  sessionId: string;
  configurationRevision: string;
  cell: CellRecord;
  events: SessionEvent[];
}

export interface HeadlessRuntime {
  assertRecordable(project: string, value: unknown): Promise<void>;
  validateCell(
    source: string,
    sdk: HeadlessSdk & { declarations: string },
  ): { valid: boolean; diagnostics: NonNullable<CellRecord["diagnostics"]> };
  packageRevision(packages: HeadlessPackage[]): string;
  listRuns(project: string): Promise<
    {
      sessionId: string;
      id: string;
      status: CellRecord["status"];
      startedAt: string;
      finishedAt?: string | undefined;
    }[]
  >;
  getRun(project: string, id: string): Promise<HeadlessRun>;
  cancelRun(project: string, id: string): Promise<HeadlessRun>;
  sdkForPins(packages: HeadlessPackage[]): HeadlessSdk;
  openSession(
    project: string,
    name: string,
    packages?: HeadlessPackage[],
  ): Promise<SessionHistory>;
  inspectSession(project: string, name: string): Promise<SessionHistory>;
  closeSession(project: string, name: string): Promise<SessionHistory>;
  executeCode(project: string, code: HeadlessCode): Promise<CellReply>;
}
