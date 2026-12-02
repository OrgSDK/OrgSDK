import type { PackagePin } from "./packages";

// Catalogue availability means a release exists. This describes only prerequisites
// visible in that exact release, without assuming its external services are available.
export function localExecution(pin: PackagePin) {
  const requirements: string[] = [];
  if (pin.slug === "shell") {
    requirements.push(
      "Shell commands require an installation-managed approval policy.",
    );
  }
  if (typeof pin.auth.type === "string" && pin.auth.type !== "none") {
    requirements.push(
      `This release requires installation-managed ${pin.auth.type} credentials.`,
    );
  }
  const fields = pin.configuration_schema.required;
  if (Array.isArray(fields) && fields.length) {
    requirements.push(
      `This release requires installation configuration for ${fields.filter((key) => typeof key === "string").join(", ")}.`,
    );
  }
  const credentialedFunctions = pin.tools
    .filter(
      (tool) =>
        Array.isArray(tool.requiredCredentials) &&
        tool.requiredCredentials.length,
    )
    .flatMap((tool) => (typeof tool.name === "string" ? [tool.name] : []));
  const installationOnly =
    requirements.length > 0 ||
    (pin.tools.length > 0 && credentialedFunctions.length === pin.tools.length);
  const needsInstallation =
    installationOnly || credentialedFunctions.length > 0;
  return {
    status: installationOnly
      ? "requires_installation"
      : needsInstallation
        ? "some_functions_require_installation"
        : "no_installation_requirements_declared",
    requirements,
    functions_requiring_credentials: credentialedFunctions,
    ...(needsInstallation && {
      installation_guide:
        "https://github.com/OrgSDK/OrgSDK/blob/main/docs/installation-2.10.md",
    }),
  };
}
