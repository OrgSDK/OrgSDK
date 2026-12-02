import type { CellReply, SessionHistory } from "../sessions/types";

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

export interface HeadlessRuntime {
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
