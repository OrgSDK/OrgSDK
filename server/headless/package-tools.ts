import { z } from "zod";
import { releaseSchema } from "../plugins/catalog-schemas";
import { librarySearchInput } from "../plugins/library-search";
import { localTool } from "./local-tool";
import { localExecution } from "./package-requirements";
import {
  checkPackageUpdates,
  packageDocs,
  readPackagePins,
  searchPackages,
  usePackage,
} from "./packages";

const { slug, version } = releaseSchema.shape;

export const packageTools = [
  localTool(
    "search_plugin_library",
    "Find published packages by the job you want to do. Check local_execution for installation-only prerequisites before selecting a release.",
    librarySearchInput,
    async (_project, { query, limit }) => searchPackages(query, limit),
  ),
  localTool(
    "list_plugins",
    "List packages selected in this project.",
    z.strictObject({}),
    async (project) =>
      (await readPackagePins(project)).map((pin) => ({
        slug: pin.slug,
        version: pin.version,
        description: pin.description,
        enabled: true,
        local_execution: localExecution(pin),
      })),
  ),
  localTool(
    "list_project_plugins",
    "Inspect the project's exact package pins and declared setup requirements.",
    z.strictObject({}),
    async (project) =>
      (await readPackagePins(project)).map((pin) => ({
        slug: pin.slug,
        version: pin.version,
        digest: pin.digest,
        description: pin.description,
        auth: pin.auth,
        configuration_schema: pin.configuration_schema,
        local_execution: localExecution(pin),
      })),
  ),
  localTool(
    "select_package",
    "Pin a published package version in orgsdk/packages. A new session uses the selected versions.",
    z.strictObject({ slug, version }),
    async (project, args) => usePackage(project, args.slug, args.version),
  ),
  localTool(
    "get_package_docs",
    "Read function signatures, documentation and setup requirements for an exact package version. Omit version to use the project pin.",
    z.strictObject({ slug, version: version.optional() }),
    async (project, args) => packageDocs(project, args.slug, args.version),
  ),
  localTool(
    "get_package_updates",
    "Read available package versions and publisher notes while keeping the current pins.",
    z.strictObject({ slug: slug.optional() }),
    async (project, args) => checkPackageUpdates(project, args.slug),
  ),
];
