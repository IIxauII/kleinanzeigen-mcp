/** An object with keys to read: what `JSON.parse` gives for `{…}`, and neither `null` nor an array. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
