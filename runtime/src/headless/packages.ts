import { createHash } from "node:crypto";
import { z } from "zod";
import type { HeadlessPackage, HeadlessSdk } from "./contracts";
import { slugToNamespace } from "../engine/plugins/namespace";
import { canonicalJson } from "../sessions/values";
import { SessionBrowser } from "../session-browser";
import { invokeSessionTool } from "../session-tool-process";
import type { SessionFunction } from "../sessions/types";

export const packageSchema = z.object({
  slug: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*$/),
  version: z.string().min(1).max(100),
  distribution: z.literal("external"),
  contract_version: z.literal(1),
  package_url: z.url({ protocol: /^https$/ }),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  auth: z.object({ type: z.string().optional() }),
  tools: z.array(z.record(z.string(), z.json())).max(1000),
});

export function packageRevision(packages: HeadlessPackage[]): string {
  return createHash("sha256")
    .update(
      canonicalJson(
        packages
          .map((pin) => packageSchema.parse(pin))
          .sort((a, b) => a.slug.localeCompare(b.slug)),
      ),
    )
    .digest("hex");
}

export function sdkForPins(packages: HeadlessPackage[]): HeadlessSdk {
  return {
    plugins: packages.map((pin) => ({
      slug: pin.slug,
      available: true,
      metadata_complete: true,
      namespace: slugToNamespace(pin.slug),
      tools: pin.tools.map((tool) => ({
        ...tool,
        name: z.string().parse(tool.name),
        calling: "named" as const,
      })),
    })),
  };
}

export function localPackages(
  packages: HeadlessPackage[],
  directory: string,
  workspace: string,
) {
  const sdk = sdkForPins(packages);
  let browser: SessionBrowser | undefined;
  let activeCalls = 0;
  const options = {
    directory,
    hostWorkspaceDirectory: workspace,
    agentId: crypto.randomUUID(),
    mode: "host" as const,
    localPlugin: true,
    // The existing worker protocol needs a base URL. Credential-free external packages
    // make no platform calls; deliberately provide no reachable authority.
    base: "https://orgsdk.invalid",
  };
  const functions: SessionFunction[] = packages.flatMap((pin, index) => {
    const metadata = sdk.plugins[index];
    const plugin = {
      ...pin,
      source: "",
      credential_id: null,
    };
    return metadata.tools.map((tool) => ({
      name: `${metadata.namespace}.${tool.name}`,
      handler: async (args: unknown[], context) => {
        if (
          pin.slug === "shell" ||
          (pin.auth.type && pin.auth.type !== "none") ||
          (Array.isArray(tool.requiredCredentials) &&
            tool.requiredCredentials.length)
        ) {
          throw new Error(
            "This function requires installation-managed credentials or approval and cannot run in a local project.",
          );
        }
        if (args.length > 1)
          throw new Error("Pass a single named arguments object.");
        const input = z.record(z.string(), z.json()).parse(args[0] ?? {});
        context.signal.throwIfAborted();
        if (activeCalls >= 4) {
          throw new Error(
            "At most four plugin calls may run concurrently in a cell",
          );
        }
        activeCalls++;
        try {
          if (pin.slug === "playwright-local") {
            browser ??= new SessionBrowser(
              {
                ...options,
                name: `orgsdk-headless-browser-${options.agentId}`,
              },
              plugin,
            );
            return await browser.call(tool.name, input, context.signal);
          }
          return await invokeSessionTool(
            options,
            plugin,
            tool.name,
            input,
            "",
            context.signal,
          );
        } finally {
          activeCalls--;
        }
      },
    }));
  });
  return {
    sdk,
    functions,
    close: async () => {
      await browser?.close();
    },
  };
}
