import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { SessionRedactor } from "../sessions/redaction";
import { readPrivateText } from "./paths";

const valuesSchema = z.array(z.string().min(1).max(4096)).max(64);

export async function privateValues(project: string) {
  const file = process.env.ORGSDK_REDACT_FILE;
  if (!file) return [];
  // A harness supplies this path explicitly. A checkout must never be able to
  // select a credential file by declaring its location inside project metadata.
  try {
    if (!isAbsolute(file) || (await realpath(file)) !== resolve(file))
      throw new Error();
    const path = relative(await realpath(project), resolve(file));
    if (path !== ".." && !path.startsWith(".." + sep)) throw new Error();
    const contents = await readPrivateText(file, 65_536);
    return valuesSchema.parse(JSON.parse(contents));
  } catch {
    throw new Error(
      "ORGSDK_REDACT_FILE must be an absolute, owner-private regular file outside the project, with no symlinks and a JSON array of up to 64 nonempty strings.",
    );
  }
}

export function protectRecords(values: string[]) {
  const redactor = new SessionRedactor();
  for (const secret of values) redactor.remember(secret);
  return {
    redact: (value: unknown) =>
      values.length ? redactor.redact(value) : value,
    check(value: unknown) {
      if (!values.length) return;
      const containsSecret = (entry: unknown): boolean => {
        if (typeof entry === "string")
          return values.some((secret) => entry.includes(secret));
        if (Array.isArray(entry)) return entry.some(containsSecret);
        if (entry !== null && typeof entry === "object") {
          return Object.entries(entry).some(
            ([key, item]) => containsSecret(key) || containsSecret(item),
          );
        }
        return false;
      };
      if (containsSecret(value))
        throw new Error(
          "The submission contains a protected value and cannot be recorded.",
        );
    },
  };
}

export async function assertRecordable(project: string, value: unknown) {
  protectRecords(await privateValues(project)).check(value);
}
