/**
 * What a drift run has to say, and what the process exits with.
 *
 * One run covers **both** datasets, and each keeps its own outcome: the stderr
 * report always names them separately, because a caller decides whether to open
 * an issue from the *report* rather than from the process exit. A dataset at
 * `drifted` stays visible as drift even when the other dataset's outage pushed
 * the exit to `2` — real drift is never swallowed by the other half's failure
 * (SPEC 7, `docs/maintenance.md`).
 */

import { z } from "zod";
import { isRecord } from "../../src/record.ts";

/** Both bundled datasets, in the order a run reports them. */
export const DATASET_NAMES = ["categories", "locations"] as const;

export type DatasetName = (typeof DATASET_NAMES)[number];

/** A node that kept its id and changed its German name. */
export type Rename = { id: number; from: string; to: string };

export type DatasetReport =
  | { dataset: DatasetName; outcome: "clean"; bundled_count: number; live_count: number }
  | {
      dataset: DatasetName;
      outcome: "drifted";
      bundled_count: number;
      live_count: number;
      added: number[];
      removed: number[];
      renamed: Rename[];
    }
  | { dataset: DatasetName; outcome: "unavailable"; message: string };

/** What a maintainer runs when a dataset has drifted. Drift is fixed by shipping a new version. */
export const REBUILD_COMMANDS: Record<DatasetName, string> = {
  categories: "npm run generate:category-tree",
  locations: "npm run generate:cities",
};

/** How each dataset's ids are written down: `c210`, `l3331`. */
const ID_PREFIX: Record<DatasetName, string> = { categories: "c", locations: "l" };

/** The live side of a dataset: every id it published, and the names it carried. */
export type LiveDataset = {
  ids: ReadonlySet<number>;
  /**
   * `null` where the legs that ran carry no names at all — the categories
   * sitemap has ids and no labels — which is *renames not checked* rather than
   * *no renames*. Stated rather than left absent, so the difference cannot be
   * lost by forgetting a field.
   */
  names: ReadonlyMap<number, string> | null;
};

const ascending = (left: number, right: number): number => left - right;

/**
 * The verdict for one dataset: set difference both ways, plus the names that
 * changed under an id that stayed. Order in either input is immaterial.
 *
 * A rename is drift in its own right: `find_location` matches on the name, so a
 * locality renamed on the site stops resolving from the bundled dataset even
 * though its id is untouched (CONTEXT.md, *Location drift*).
 */
export function reportFor(
  dataset: DatasetName,
  bundled: ReadonlyMap<number, string>,
  live: LiveDataset,
): DatasetReport {
  const counts = { bundled_count: bundled.size, live_count: live.ids.size };
  const added = [...live.ids].filter((id) => !bundled.has(id)).toSorted(ascending);
  const removed = [...bundled.keys()].filter((id) => !live.ids.has(id)).toSorted(ascending);
  const renamed: Rename[] = [];
  for (const [id, name] of live.names ?? new Map<number, string>()) {
    const was = bundled.get(id);
    if (was !== undefined && was !== name) renamed.push({ id, from: was, to: name });
  }
  renamed.sort((left, right) => ascending(left.id, right.id));

  if (added.length === 0 && removed.length === 0 && renamed.length === 0) {
    return { dataset, outcome: "clean", ...counts };
  }
  return { dataset, outcome: "drifted", ...counts, added, removed, renamed };
}

const CountsSchema = z.object({ bundled_count: z.number(), live_count: z.number() });
const ChangesSchema = z.object({
  added: z.array(z.number()),
  removed: z.array(z.number()),
  renamed: z.array(z.object({ id: z.number(), from: z.string(), to: z.string() })),
});
const MessageSchema = z.object({ message: z.string() });

/** The fields `schema` names, or `complaint` in place of zod's own account of what is missing. */
function read<T>(schema: z.ZodType<T>, entry: unknown, complaint: string): T {
  const result = schema.safeParse(entry);
  if (!result.success) throw new Error(complaint, { cause: result.error });
  return result.data;
}

function readReport(entry: unknown, index: number): DatasetReport {
  const where = `not a drift report: entry ${index}`;
  const stated = isRecord(entry) ? entry : {};
  const dataset = DATASET_NAMES.find((name) => name === stated["dataset"]);
  if (dataset === undefined) throw new Error(`${where} names no known dataset`);

  switch (stated["outcome"]) {
    case "clean":
      return { dataset, outcome: "clean", ...read(CountsSchema, stated, `${where} is missing its counts`) };
    case "drifted":
      return {
        dataset,
        outcome: "drifted",
        ...read(CountsSchema, stated, `${where} is missing its counts`),
        ...read(ChangesSchema, stated, `${where} is drifted without saying what changed`),
      };
    case "unavailable":
      return {
        dataset,
        outcome: "unavailable",
        ...read(MessageSchema, stated, `${where} is unavailable without a reason`),
      };
    default:
      throw new Error(`${where} has no known outcome`);
  }
}

/**
 * The report as `check-drift.ts --json` writes it, read back.
 *
 * Checked against the union rather than cast, and per outcome rather than by
 * two fields: a `drifted` entry missing its `added` array would otherwise pass
 * and fail later inside `formatReport`, with a `TypeError` in place of a
 * message saying what is wrong with the file.
 */
export function parseReports(json: string): DatasetReport[] {
  const parsed: unknown = JSON.parse(json);
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error("not a drift report: expected a non-empty array");
  }
  return parsed.map(readReport);
}

/** Reports a leg that never produced readable bytes, which is not the same as a clean dataset. */
export function unavailable(dataset: DatasetName, error: unknown): DatasetReport {
  return {
    dataset,
    outcome: "unavailable",
    message: error instanceof Error ? error.message : String(error),
  };
}

/**
 * `2` outranks `1` outranks `0`: one process, one exit code, two datasets.
 *
 * `2` is deliberately not `0` — a check that never reached the site has not
 * established that the bundle is current — and it outranks `1` because a run
 * with a leg missing cannot claim to have found *all* the drift there is.
 */
export function driftExitCode(reports: readonly DatasetReport[]): number {
  if (reports.some((report) => report.outcome === "unavailable")) return 2;
  if (reports.some((report) => report.outcome === "drifted")) return 1;
  return 0;
}

/** A taxonomy-wide change should not fill a terminal: ten, then a count. */
const SHOWN = 10;

function firstFew<T>(items: readonly T[], render: (item: T) => string): string[] {
  const shown = items.slice(0, SHOWN).map(render);
  return items.length > SHOWN ? [...shown, `… and ${items.length - SHOWN} more`] : shown;
}

/**
 * The report a maintainer and a CI job both read, one dataset per block, in a
 * fixed order so a diff between two runs is legible.
 */
export function formatReport(reports: readonly DatasetReport[]): string[] {
  const lines: string[] = [];
  for (const report of reports) {
    const prefix = ID_PREFIX[report.dataset];
    if (report.outcome === "unavailable") {
      lines.push(`${report.dataset}: UNAVAILABLE — ${report.message}`);
      continue;
    }
    const counts = `${report.bundled_count} bundled, ${report.live_count} live`;
    if (report.outcome === "clean") {
      lines.push(`${report.dataset}: clean — ${counts}`);
      continue;
    }
    lines.push(`${report.dataset}: DRIFTED — ${counts}`);
    const ids = (list: readonly number[]) => firstFew(list, (id) => `${prefix}${id}`).join(", ");
    if (report.added.length > 0) {
      lines.push(`  added ${report.added.length}: ${ids(report.added)}`);
    }
    if (report.removed.length > 0) {
      lines.push(`  REMOVED ${report.removed.length}: ${ids(report.removed)}`);
    }
    for (const line of firstFew(report.renamed, ({ id, from, to }) => `renamed: ${prefix}${id} ${from} → ${to}`)) {
      lines.push(`  ${line}`);
    }
    lines.push(`  rebuild: ${REBUILD_COMMANDS[report.dataset]}`);
  }
  return lines;
}
