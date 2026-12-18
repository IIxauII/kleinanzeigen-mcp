/**
 * Build-time generator for `data/category-tree.json`.
 *
 * Run by a maintainer, never by the server (SPEC 7):
 *
 *     npm run generate:category-tree
 *
 * Ids come from `sitemap_categories.xml`, which is depth-first and whose id set
 * is byte-identical to the disallowed `/s-kategorie-baum.html` tree — so
 * partitioning it at the top-level markers recovers every parent's child set
 * exactly. The top-level ids come from the homepage search form's category
 * picker, which confirms the same partitions independently; German labels come
 * from the homepage nav, and any it omits are recovered from their parents'
 * browse pages. Only the sitemap is complete; the homepage is a label
 * convenience, not a source of truth.
 */
import * as cheerio from "cheerio";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import {
  CATEGORIES_SITEMAP_URL,
  parseCategorySitemap,
  type CategorySitemapEntry,
} from "../src/categories/category-sitemap.ts";
import { CategoryNodeSchema, type CategoryNode } from "../src/categories/category-tree.ts";
import { isRecord } from "../src/record.ts";
import { createGet, note, ORIGIN } from "./lib/site.ts";

const OUTPUT = new URL("../data/category-tree.json", import.meta.url);

function fail(message: string): never {
  throw new Error(`category tree generation failed: ${message}`);
}

/** Serialised at the shared 1500 ms gap, the same one the drift check holds (SPEC 2.8). */
const get = createGet();

/**
 * Decodes one value of an Astro island's `props` attribute, which wraps every
 * value as `[tag, value]`: `0` a plain value, `1` an array of wrapped values.
 * Only the `categories` prop is decoded, and it uses no other tag.
 */
function decodeAstroProp(value: unknown): unknown {
  if (Array.isArray(value)) {
    const slots: unknown[] = value;
    const [tag, inner] = slots;
    if (tag === 0) return decodeAstroProp(inner);
    if (tag === 1 && Array.isArray(inner)) return inner.map(decodeAstroProp);
    fail(`the search form's category list carries an Astro value tagged ${JSON.stringify(tag)}`);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, decodeAstroProp(inner)]));
  }
  return value;
}

/** The picker's id for one category. */
function pickerId(category: unknown): number {
  const stated = isRecord(category) ? category["id"] : undefined;
  const id = Number(stated);
  if (!Number.isInteger(id)) fail(`the search form offered a category with id ${JSON.stringify(stated)}`);
  return id;
}

/**
 * The top-level ids and each one's children, from the search form's category
 * picker. Since the October 2026 redesign the homepage nav is a flat list with
 * no top-level marker, so the picker's tree is the one place the homepage
 * still says which are L1. Its `id: 0` entry is "Alle Kategorien", not a
 * category.
 */
function readPicker($: cheerio.CheerioAPI): Map<number, Set<number>> {
  const props = $("astro-island[component-url*='SearchForm']").attr("props");
  if (props === undefined) fail("the homepage has no search form to read top-level categories from");
  const parsed: unknown = JSON.parse(props);
  const raw = isRecord(parsed) ? parsed["categories"] : undefined;
  const categories = raw === undefined ? undefined : decodeAstroProp(raw);
  if (!Array.isArray(categories)) fail("the search form props carry no category list");

  const picker = new Map<number, Set<number>>();
  const listed: unknown[] = categories;
  for (const category of listed) {
    const id = pickerId(category);
    if (id === 0) continue;
    const nested = isRecord(category) ? category["children"] : undefined;
    const children: unknown[] = Array.isArray(nested) ? nested : [];
    picker.set(id, new Set(children.map(pickerId)));
  }
  return picker;
}

/** The picker's top-level tree, and every label the nav does render. */
function readHomepage(html: string): { picker: Map<number, Set<number>>; labels: Map<number, string> } {
  const $ = cheerio.load(html);

  const picker = readPicker($);
  if (picker.size === 0) fail("the homepage search form offered no top-level categories");

  const labels = new Map<number, string>();
  for (const element of $("a[href]").toArray()) {
    const id = /^\/s-.+\/c(\d+)$/u.exec($(element).attr("href") ?? "")?.[1];
    if (id === undefined) continue;
    const label = $(element).text().trim();
    if (label !== "") labels.set(Number(id), label);
  }
  return { picker, labels };
}

/**
 * Fails unless every top-level category has the same children in the sitemap
 * partition as in the picker. A picker that drops an L1 or promotes an L2
 * would otherwise re-parent a whole partition without any error.
 */
function crossCheckPartitions(nodes: CategoryNode[], picker: Map<number, Set<number>>): void {
  for (const [id, pickerChildren] of picker) {
    const sitemapChildren = new Set(nodes.filter((node) => node.parent_id === id).map((node) => node.category_id));
    const onlySitemap = [...sitemapChildren].filter((child) => !pickerChildren.has(child));
    const onlyPicker = [...pickerChildren].filter((child) => !sitemapChildren.has(child));
    if (onlySitemap.length > 0 || onlyPicker.length > 0) {
      fail(
        `c${id}'s children differ between the sitemap and the search form: ` +
          `sitemap only [${onlySitemap.map((c) => `c${c}`).join(", ")}], ` +
          `search form only [${onlyPicker.map((c) => `c${c}`).join(", ")}]`,
      );
    }
  }
}

/** Recovers one label the nav omits, from its parent's browse page. */
async function recoverLabel(node: CategorySitemapEntry, parentPath: string): Promise<string> {
  const $ = cheerio.load(await get(`${ORIGIN}${parentPath}`));
  const label = $(`a[href='${node.path}']`).first().text().trim();
  if (label === "") fail(`no label for c${node.category_id} on its parent's browse page`);
  return label;
}

async function generate(): Promise<CategoryNode[]> {
  const entries = parseCategorySitemap(await get(CATEGORIES_SITEMAP_URL));
  const { picker, labels } = readHomepage(await get(`${ORIGIN}/`));

  const topLevel = new Set(picker.keys());
  for (const id of topLevel) {
    if (!entries.some((entry) => entry.category_id === id)) {
      fail(`the homepage search form offered top-level c${id}, which the sitemap does not list`);
    }
  }
  if (!topLevel.has(entries[0]?.category_id ?? -1)) {
    fail("the sitemap does not open on a top-level category, so it is not depth-first");
  }

  const nodes: CategoryNode[] = [];
  let parent: CategoryNode | null = null;

  for (const entry of entries) {
    const isTopLevel = topLevel.has(entry.category_id);
    const node: CategoryNode = {
      category_id: entry.category_id,
      name: labels.get(entry.category_id) ?? "",
      slug: entry.slug,
      path: entry.path,
      parent_id: isTopLevel ? null : (parent?.category_id ?? null),
      parent_name: isTopLevel ? null : (parent?.name ?? null),
    };
    if (!isTopLevel && node.parent_id === null) {
      fail(`c${entry.category_id} has no top-level category above it`);
    }
    nodes.push(node);
    if (isTopLevel) parent = node;
  }
  crossCheckPartitions(nodes, picker);

  const omitted = nodes.filter((node) => node.name === "");
  if (omitted.length > 0) {
    note(`the homepage nav omitted ${omitted.length} node(s); recovering from browse pages`);
  }
  for (const node of omitted) {
    const parentNode = nodes.find((candidate) => candidate.category_id === node.parent_id);
    if (parentNode === undefined || parentNode.name === "") {
      fail(`cannot recover c${node.category_id}: its parent has no browse page label either`);
    }
    node.name = await recoverLabel(node, parentNode.path);
    node.parent_name = parentNode.name;
    note(`recovered c${node.category_id} → ${node.name}`);
  }

  for (const node of nodes) {
    if (node.name === "") fail(`c${node.category_id} came out without a German label`);
  }
  return nodes;
}

/**
 * Names what changed against the dataset already committed. Drift is fixed by
 * shipping a new version, so this reports rather than decides — but a silent
 * regeneration that loses nodes is exactly what it exists to make loud (SPEC 7).
 */
function reportDrift(nodes: CategoryNode[]): void {
  if (!existsSync(OUTPUT)) {
    note("no dataset was committed yet, so there is nothing to diff against");
    return;
  }
  // Only what the comparison reads, so a node that gains a field can still be diffed.
  const previous = z
    .array(CategoryNodeSchema.pick({ category_id: true, name: true }))
    .parse(JSON.parse(readFileSync(OUTPUT, "utf8")));
  const before = new Set(previous.map((node) => node.category_id));
  const after = new Set(nodes.map((node) => node.category_id));
  const added = [...after].filter((id) => !before.has(id));
  const removed = [...before].filter((id) => !after.has(id));
  const renamed = nodes.filter((node) => {
    const was = previous.find((candidate) => candidate.category_id === node.category_id);
    return was !== undefined && was.name !== node.name;
  });

  if (added.length === 0 && removed.length === 0 && renamed.length === 0) {
    note(`no drift: the same ${nodes.length} categories, same labels`);
    return;
  }
  if (added.length > 0) note(`added: ${added.map((id) => `c${id}`).join(", ")}`);
  if (removed.length > 0) note(`REMOVED: ${removed.map((id) => `c${id}`).join(", ")}`);
  for (const node of renamed) note(`renamed: c${node.category_id} → ${node.name}`);
}

// The shared `get` throws a bare `SiteError`; `fail` is what names this script
// in every other message, so a failure reads the same wherever it came from.
const nodes = await generate().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
const topLevelCount = nodes.filter((node) => node.parent_id === null).length;

reportDrift(nodes);
writeFileSync(OUTPUT, `${JSON.stringify(nodes, null, 2)}\n`, "utf8");
note(
  `wrote ${nodes.length} categories (${topLevelCount} top-level, ` +
    `${nodes.length - topLevelCount} sub) to ${OUTPUT.pathname}`,
);
