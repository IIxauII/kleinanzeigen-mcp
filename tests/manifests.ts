import { readFileSync } from "node:fs";
import { z } from "zod";

/** A JSON file of this repository, by its path from the root. */
export const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

/**
 * `package.json`, for the tests that hold another file against it. Loose, so a
 * key it should not carry is still there for a test to find.
 */
const PackageJsonSchema = z.looseObject({
  name: z.string(),
  version: z.string(),
  mcpName: z.string(),
  description: z.string(),
  homepage: z.string(),
  repository: z.string(),
  bugs: z.string(),
  author: z.string(),
  license: z.string(),
  keywords: z.array(z.string()),
  bin: z.record(z.string(), z.string()),
  files: z.array(z.string()),
  engines: z.object({ node: z.string() }),
  scripts: z.record(z.string(), z.string()),
  devDependencies: z.record(z.string(), z.string()),
});

export const pkg = PackageJsonSchema.parse(readJson("package.json"));

/** A file read for the version it states. */
export const VersionedSchema = z.looseObject({ version: z.string() });

/** `plugin/.mcp.json`. Loose, so an `env` block written there is still there to be refused. */
export const McpJsonSchema = z.strictObject({
  mcpServers: z.strictObject({ kleinanzeigen: z.looseObject({ command: z.string(), args: z.array(z.string()) }) }),
});
