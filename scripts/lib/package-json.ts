import { readFileSync } from "node:fs";
import { z } from "zod";

/** The fields of `package.json` the release scripts build on. */
const PackageJsonSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  mcpName: z.string().min(1),
  repository: z.url(),
});

/** This repository's own `package.json`, read on every call: the release bumps it between two steps. */
export function readPackageJson(): z.infer<typeof PackageJsonSchema> {
  const path = new URL("../../package.json", import.meta.url);
  return PackageJsonSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}
