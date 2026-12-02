import { z } from "zod";
import { pluginSchema } from "./contract";
import { loadLocalPlugin } from "./plugins";
import { readStdin } from "./process-runtime";
import { jsonValue } from "./sessions/values";

const { plugin, agentId, name, args } = z
  .object({
    type: z.literal("session_plugin_call"),
    agentId: z.uuid(),
    plugin: pluginSchema,
    name: z.string(),
    args: z.record(z.string(), z.json()),
  })
  .parse(JSON.parse(await readStdin()));
const functions = await loadLocalPlugin(plugin, agentId);
const fn = functions.find((entry) => entry.name === name);
if (!fn || fn.calling !== "named" || fn.requiredCredentials?.length) {
  throw new Error("This function is unavailable to the local project.");
}
const result = jsonValue(await fn.handler(args));
process.stdout.write(JSON.stringify({ result }) + "\n");
