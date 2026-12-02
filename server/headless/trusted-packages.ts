import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { HeadlessPackage } from "../../runtime/src/headless/contracts";
import { catalogEntries } from "../plugins/catalog";
import { releaseSchema } from "../plugins/catalog-schemas";
import { canonicalJson } from "../shared/validation";

const release = releaseSchema.shape;
const executionFields = z.object({
  slug: release.slug,
  version: release.version,
  distribution: release.distribution,
  contract_version: release.contract_version,
  digest: release.digest,
  package_url: release.package_url,
  tools: release.tools,
  auth: release.auth,
  configuration_schema: release.configuration_schema,
});

const hash = (text: string) => createHash("sha256").update(text).digest("hex");
function hasCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

async function cacheDirectory(project: string) {
  const state = resolve(
    process.env.XDG_STATE_HOME || join(homedir(), ".local/state"),
  );
  await mkdir(state, { recursive: true, mode: 0o700 });
  const root = await realpath(state);
  const directory = join(root, "orgsdk-package-receipts");
  const path = relative(await realpath(project), directory);
  // A project supplied by another harness can include any tracked files. Never
  // treat receipts inside that project's checkout as independent provenance.
  if (!(path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path))) {
    return undefined;
  }
  await mkdir(directory, { mode: 0o700 }).catch((error: unknown) => {
    if (!hasCode(error, "EEXIST")) {
      throw error;
    }
  });
  const stat = await lstat(directory);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    (stat.mode & 0o077) !== 0
  ) {
    throw new Error(
      "Package verification needs a private per-user receipt directory.",
    );
  }
  return directory;
}

/** Authenticate executable lock data before handing it to an OS-user-owned plugin worker. */
export async function verifyExecutionPins(
  project: string,
  pins: HeadlessPackage[],
) {
  if (pins.length === 0) {
    return;
  }
  const catalog = process.env.PLUGIN_CATALOG_PATH
    ? resolve(process.env.PLUGIN_CATALOG_PATH)
    : (process.env.PLUGIN_CATALOG_URL ??
      "https://orgsdk.ai/plugins/releases.json");
  const directory = await cacheDirectory(project);
  let entries: Awaited<ReturnType<typeof catalogEntries>> | undefined;
  for (const pin of pins) {
    const fields = executionFields.parse(pin);
    const fingerprint = hash(canonicalJson({ catalog, fields }));
    const file = directory && join(directory, fingerprint);
    if (file) {
      try {
        const stat = await lstat(file);
        if (
          stat.isFile() &&
          stat.uid === process.getuid?.() &&
          (stat.mode & 0o077) === 0 &&
          stat.size === fingerprint.length &&
          (await readFile(file, "utf8")) === fingerprint
        ) {
          continue;
        }
      } catch (error) {
        if (!hasCode(error, "ENOENT")) {
          throw error;
        }
      }
    }

    entries ??= await catalogEntries();
    const published = entries.find(
      (entry) => entry.slug === pin.slug && entry.version === pin.version,
    );
    if (
      !published ||
      canonicalJson(executionFields.parse(published)) !== canonicalJson(fields)
    ) {
      throw new Error(
        `Package ${pin.slug}@${pin.version} does not match the configured catalogue. Select its published version before execution.`,
      );
    }
    if (file) {
      const temporary = file + "." + randomUUID();
      try {
        await writeFile(temporary, fingerprint, { flag: "wx", mode: 0o600 });
        await rename(temporary, file);
      } finally {
        await rm(temporary, { force: true });
      }
    }
  }
}
