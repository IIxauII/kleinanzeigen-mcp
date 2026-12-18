import { ParseError } from "./fetch/errors.ts";

/**
 * A capture group the pattern guarantees, read **loudly**.
 *
 * The compiler types every group as possibly absent, and only the pattern knows
 * better. An edit that drops or renumbers a group would otherwise travel on as
 * `undefined` and come out the far side as a `NaN` id (SPEC 5.8).
 *
 * For a group the pattern makes optional, index the match and handle the gap.
 */
export function group(match: RegExpExecArray, index: number): string {
  const captured = match[index];
  if (captured === undefined) {
    throw new ParseError(`group ${index} captured nothing in ${JSON.stringify(match[0].slice(0, 80))}`);
  }
  return captured;
}
