import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import { group } from "./capture-group.ts";
import { createServer } from "./server.ts";
import { specSection } from "./spec-section.ts";
import { VERSION } from "./version.ts";
import { defined } from "../tests/support.ts";
import { pkg } from "../tests/manifests.ts";

/**
 * §4.6 gives the server's `Implementation` as a literal object. `name` and
 * `version` were always there; `title`, `description` and `websiteUrl` are the
 * fields whose absence left a client listing installed servers showing the
 * bare slug, so they are pinned to the spec rather than to a copy of it.
 */
type SpecIdentity = { name: string; title: string; description: string; websiteUrl: string };

function identityInSpec(): SpecIdentity {
  const block = /```ts\n\{\n([\s\S]*?)\n\}\n```/u.exec(specSection("4.6"));
  if (block === null) throw new Error("SPEC 4.6 no longer gives the server Implementation");
  const fields = new Map(
    [...group(block, 1).matchAll(/^ {2}(\w+): "([^"]*)",$/gmu)].map((field) => [group(field, 1), group(field, 2)]),
  );
  // `version: VERSION` is the one unquoted field, so it is absent by design;
  // every other one is named here, so a spec that drops one fails loudly.
  const stated = (field: string): string => defined(fields.get(field), `the server's ${field} in SPEC 4.6`);
  return {
    // Spread first, so a field the spec gains is compared as well.
    ...Object.fromEntries(fields),
    name: stated("name"),
    title: stated("title"),
    description: stated("description"),
    websiteUrl: stated("websiteUrl"),
  };
}

async function serverIdentity() {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([createServer().connect(serverTransport), client.connect(clientTransport)]);
  return client.getServerVersion();
}

describe("the server identity", () => {
  it("declares the name, title, description and site from SPEC 4.6", async () => {
    expect(await serverIdentity()).toEqual({ ...identityInSpec(), version: VERSION });
  });

  /**
   * The description is one string reused in five slots (§4.6). `package.json`
   * is the one this repo already carries, so drift between the two fails here.
   */
  it("shares its description with package.json, verbatim", async () => {
    expect((await serverIdentity())?.description).toBe(pkg.description);
  });

  /** No icon on the server either, for the reasons §4.6 gives on the tools. */
  it("ships no icons", async () => {
    expect(await serverIdentity()).not.toHaveProperty("icons");
  });
});
