import { constants } from "node:fs";
import { open } from "node:fs/promises";

// The caller holds a directory descriptor for the parent through withProjectDirectory.
export async function readProjectText(path: string) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1) {
      throw new Error(
        "OrgSDK project data must use ordinary files with a single link.",
      );
    }
    return await file.readFile("utf8");
  } finally {
    await file.close();
  }
}
