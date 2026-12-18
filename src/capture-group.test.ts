import { describe, expect, it } from "vitest";
import { group } from "./capture-group.ts";
import { ParseError } from "./fetch/errors.ts";

function match(pattern: RegExp, text: string): RegExpExecArray {
  const found = pattern.exec(text);
  if (found === null) throw new Error("the pattern did not match");
  return found;
}

describe("a guaranteed capture group", () => {
  it("is read by its index, and an empty capture is a capture", () => {
    expect(group(match(/^c(\d+)$/u, "c210"), 1)).toBe("210");
    expect(group(match(/^c(\d*)$/u, "c"), 1)).toBe("");
  });

  it("is loud when the pattern has no such group, or it took no part in the match", () => {
    expect(() => group(match(/^c\d+$/u, "c210"), 1)).toThrow(ParseError);
    expect(() => group(match(/^(?:c(\d+)|l\d+)$/u, "l3331"), 1)).toThrow(/group 1 captured nothing in "l3331"/u);
  });
});
