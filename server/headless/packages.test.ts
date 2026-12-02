import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { release } from "../tests/plugin-library-fixture";
import {
  checkPackageUpdates,
  packageDocs,
  readPackagePins,
  usePackage,
} from "./packages";

let project: string;
let catalog: string;
let previousCatalog: string | undefined;

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "orgsdk-pins-"));
  catalog = join(project, "catalog.json");
  previousCatalog = process.env.PLUGIN_CATALOG_PATH;
  process.env.PLUGIN_CATALOG_PATH = catalog;
});

afterEach(async () => {
  if (previousCatalog === undefined) {
    delete process.env.PLUGIN_CATALOG_PATH;
  } else {
    process.env.PLUGIN_CATALOG_PATH = previousCatalog;
  }
  await rm(project, { recursive: true, force: true });
});

test("exact local documentation and read-only updates survive a changed or unavailable feed", async () => {
  const newer = {
    ...release,
    version: "1.3.0",
    release_notes: "Added a browser check.",
    release_notes_url: "https://catalog.test/changes/1.3.0",
    documentation: "Newer setup",
    digest: "b".repeat(64),
  };
  await writeFile(catalog, JSON.stringify([newer, release]));
  expect(await packageDocs(project, release.slug, newer.version)).toMatchObject(
    { documentation: newer.documentation, release_notes: newer.release_notes },
  );
  expect(await readPackagePins(project)).toEqual([]);
  expect(
    await usePackage(project, release.slug, release.version),
  ).toMatchObject({ version: "1.2.0", digest: release.digest });
  const path = join(project, "orgsdk", "packages", "github.json");
  const original = await readFile(path);
  expect(await checkPackageUpdates(project)).toMatchObject([
    {
      selected_version: "1.2.0",
      latest_version: "1.3.0",
      digest_matches: true,
      update_available: true,
      releases: [
        {
          version: "1.3.0",
          release_notes: newer.release_notes,
          release_notes_url: newer.release_notes_url,
        },
      ],
    },
  ]);
  expect(await readFile(path)).toEqual(original);
  await rm(catalog);
  expect(await packageDocs(project, release.slug)).toMatchObject({
    version: "1.2.0",
    documentation: release.documentation,
    release_notes: null,
    release_notes_url: null,
  });
  expect(
    await packageDocs(project, release.slug, release.version),
  ).toMatchObject({
    digest: release.digest,
    documentation: release.documentation,
  });
  expect(await readPackagePins(project)).toMatchObject([
    { slug: "github", version: "1.2.0" },
  ]);
  expect(checkPackageUpdates(project)).rejects.toThrow("Cannot read");
});

test("an unavailable release cannot replace a selected version", async () => {
  await writeFile(catalog, JSON.stringify([release]));
  await usePackage(project, "github", release.version);
  await writeFile(
    catalog,
    JSON.stringify([{ ...release, digest: "0".repeat(64) }]),
  );
  expect(usePackage(project, "github", release.version)).rejects.toThrow(
    "differs from the project pin",
  );
  await writeFile(
    catalog,
    JSON.stringify([{ ...release, version: "2.0", package_url: "" }]),
  );
  expect(usePackage(project, "github", "2.0")).rejects.toThrow(
    "published HTTPS",
  );
  expect(usePackage(project, "../escape", "1.2.0")).rejects.toThrow();
  expect(await checkPackageUpdates(project, "github")).toMatchObject([
    {
      selected_version: "1.2.0",
      selected_in_catalog: false,
      update_available: null,
    },
  ]);
  await writeFile(
    join(project, "orgsdk/packages/github.json"),
    JSON.stringify({ ...release, slug: "different" }),
  );
  expect(readPackagePins(project)).rejects.toThrow("match its filename");
});
