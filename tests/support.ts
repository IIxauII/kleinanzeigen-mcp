import { expect } from "vitest";
import { z } from "zod";

/**
 * `value`, or a failure naming what was missing. What `!` would assert
 * silently: an absent value stops the test here, not at a `TypeError` later.
 */
export function defined<T>(value: T, what = "the value under test"): NonNullable<T> {
  if (value === null || value === undefined) throw new Error(`${what} is missing`);
  return value;
}

/** This process's environment, without the `undefined` Node's type allows for an unset variable. */
export function inheritedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined) env[name] = value;
  return env;
}

/** `expect.stringContaining`, whose own type is `any`. */
export const containing = (part: string): unknown => expect.stringContaining(part);

/**
 * A tool result's structured content, as its output schema describes it. The
 * comparison is what catches a field the schema does not name: parsing alone
 * would drop it, and the assertions after this would never see it.
 */
export function structured<T>(schema: z.ZodType<T>, result: { structuredContent?: unknown }): T {
  const read = schema.parse(result.structuredContent);
  expect(read).toEqual(result.structuredContent);
  return read;
}

const TextContentSchema = z.tuple([z.object({ type: z.literal("text"), text: z.string() })]);

/** The JSON a tool result carries as its one block of text. */
export function textContent(result: { content?: unknown }): unknown {
  const [block] = TextContentSchema.parse(result.content);
  return JSON.parse(block.text);
}
