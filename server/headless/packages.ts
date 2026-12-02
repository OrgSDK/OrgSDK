import { withProjectDirectory } from "../../runtime/src/project-files";
import { readProjectText } from "./project-text";
import { localExecution } from "./package-requirements";
import { randomUUID } from "node:crypto";
import { readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";
import { catalogEntries, catalogRelease } from "../plugins/catalog";
import { releaseSchema } from "../plugins/catalog-schemas";
import { libraryResult } from "../plugins/library-result";
import { librarySearchInput, rankListings } from "../plugins/library-search";
import { marketplaceListings } from "../plugins/marketplace";
import { pluginNamespace } from "../projects/plugin-namespace";

function publicHttps(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return (
    url.protocol === "https:" && !url.username && !url.password && !url.hash
  );
}

export const packagePinSchema = releaseSchema.refine(
  (release) => publicHttps(release.package_url),
  { message: "Headless execution requires a published HTTPS package URL." },
);
export type PackagePin = z.infer<typeof packagePinSchema>;

export async function searchPackages(query: string, limit?: number) {
  const input = librarySearchInput.parse({ query, limit });
  const matches = rankListings(
    await marketplaceListings(),
    input.query,
    input.limit,
  );
  const releases = matches.length ? await catalogEntries() : [];
  return matches.map(({ listing, reason }) => {
    const release = releases.find(
      (candidate) => candidate.slug === listing.slug,
    );
    return {
      ...libraryResult(listing, reason, release),
      local_execution: release ? localExecution(release) : null,
    };
  });
}

const pinsDirectory = "orgsdk/packages";

function pinFilename(slug: string) {
  return releaseSchema.shape.slug.parse(slug) + ".json";
}

function isMissing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readPin(project: string, slug: string) {
  const file = pinFilename(slug);
  const text = await withProjectDirectory(
    project,
    pinsDirectory,
    false,
    (directory) => readProjectText(join(directory, file)),
  );
  const pin = packagePinSchema.parse(JSON.parse(text));
  if (pin.slug !== slug) {
    throw new Error(`Package slug in ${file} must match its filename.`);
  }
  return pin;
}

async function existingPin(project: string, slug: string) {
  try {
    return await readPin(project, slug);
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
    return undefined;
  }
}

async function selectedPin(project: string, slug: string) {
  const pin = await existingPin(project, slug);
  if (!pin) {
    throw new Error(
      `No version selected for ${slug}. Select a package version first.`,
    );
  }
  return pin;
}

export async function readPackagePins(project: string): Promise<PackagePin[]> {
  let filenames: string[];
  try {
    filenames = await withProjectDirectory(
      project,
      pinsDirectory,
      false,
      (directory) => readdir(directory),
    );
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
    return [];
  }
  return Promise.all(
    filenames
      .filter((name) => name.endsWith(".json"))
      .sort()
      .map((name) => readPin(project, name.slice(0, -".json".length))),
  );
}

export async function usePackage(
  project: string,
  slug: string,
  version: string,
) {
  const filename = pinFilename(slug);
  const pin = packagePinSchema.parse(await catalogRelease(slug, version));
  const current = await existingPin(project, slug);
  if (current?.version === version && current.digest !== pin.digest) {
    throw new Error(
      `Published digest for ${slug}@${version} differs from the project pin.`,
    );
  }
  await withProjectDirectory(
    project,
    pinsDirectory,
    true,
    async (directory) => {
      const target = join(directory, filename);
      const temporary = target + "." + randomUUID() + ".tmp";
      try {
        await writeFile(temporary, JSON.stringify(pin, null, 2) + "\n", {
          flag: "wx",
        });
        await rename(temporary, target);
      } finally {
        await rm(temporary, { force: true });
      }
    },
  );
  return {
    slug,
    version,
    digest: pin.digest,
    namespace: pluginNamespace(slug),
  };
}

function notes(release: PackagePin) {
  return {
    release_notes:
      typeof release.release_notes === "string" && release.release_notes.trim()
        ? release.release_notes
        : null,
    release_notes_url: publicHttps(release.release_notes_url)
      ? release.release_notes_url
      : null,
  };
}

export async function packageDocs(
  project: string,
  slug: string,
  version?: string,
) {
  let pin = await existingPin(project, slug);
  if (version !== undefined && pin?.version !== version) {
    pin = await catalogRelease(slug, version);
  }
  if (!pin) {
    throw new Error(
      `No version selected for ${slug}. Select a package version first.`,
    );
  }
  return {
    slug,
    version: pin.version,
    digest: pin.digest,
    namespace: pluginNamespace(slug),
    documentation: pin.documentation,
    local_execution: localExecution(pin),
    tools: pin.tools,
    auth: pin.auth,
    configuration_schema: pin.configuration_schema,
    ...notes(pin),
  };
}

export async function checkPackageUpdates(project: string, slug?: string) {
  const pins = slug
    ? [await selectedPin(project, slug)]
    : await readPackagePins(project);
  const releases = pins.length ? await catalogEntries() : [];
  return pins.map((pin) => {
    // The publisher prepends new releases. Use the same publication order as discovery.
    const history = releases.filter(
      (entry) => entry.slug === pin.slug && publicHttps(entry.package_url),
    );
    const selected = history.findIndex(
      (entry) => entry.version === pin.version,
    );
    const latest = history[0];
    return {
      slug: pin.slug,
      selected_version: pin.version,
      selected_digest: pin.digest,
      latest_version: latest?.version ?? null,
      selected_in_catalog: selected >= 0,
      digest_matches:
        selected >= 0 ? history[selected]?.digest === pin.digest : null,
      update_available: selected >= 0 ? selected > 0 : null,
      releases: (selected >= 0 ? history.slice(0, selected) : history).map(
        (entry) => ({
          version: entry.version,
          digest: entry.digest,
          ...notes(entry),
        }),
      ),
    };
  });
}
