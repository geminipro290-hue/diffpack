import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type FilterOptions, pathFilter } from "./filters.js";
import { type Change, type GitFile, readGitDiff } from "./gitDiff.js";
import { redactText } from "./redaction.js";
import { type SourceFile, scanDirectory } from "./scanner.js";
import { estimateTokens, type Limits, resolveLimit } from "./tokenizer.js";

export type Format = "markdown" | "json";
export interface PackOptions extends FilterOptions, Limits {
  format?: Format;
  diff?: string;
  /** Relative path to an output file inside the target, in slash notation. */
  exclude?: string;
}

type Candidate = SourceFile | GitFile;
type Entry = Change | { path: string; content: string };

const source =
  /\.(?:[cm]?[jt]sx?|py|rb|rs|go|java|kt|swift|scala|c|cc|cpp|cxx|h|hpp|cs|fs|php|sh|lua|dart|ex|exs|zig|sql|vue|svelte|v|sv|vhd|vhdl)$/i;
const core = /(?:^|\/)(?:src|core|lib|app|internal|packages)(?:\/|$)/i;
const testPath = /(?:^|\/)(?:__tests__|tests?|fixtures?|examples?)(?:\/|$)|\.(?:spec|test)\./i;
const day = 86_400_000;

/** Use the newest candidate as the clock so rerunning on an unchanged tree is stable. */
function rank(candidates: Candidate[]): Candidate[] {
  const newest = candidates.reduce((latest, entry) => Math.max(latest, entry.mtimeMs), 0);
  return candidates
    .map((file) => {
      const age = (newest - file.mtimeMs) / day;
      const score =
        (source.test(file.path) ? 30 : 0) +
        (core.test(file.path) ? 25 : 0) -
        (testPath.test(file.path) ? 15 : 0) +
        50 / (1 + age);
      return { file, score };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.file.mtimeMs - a.file.mtimeMs ||
        (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0),
    )
    .map(({ file }) => file);
}

function item(root: string, file: Candidate): Entry {
  if ("size" in file) {
    return { path: file.path, content: redactText(readFileSync(join(root, file.path), "utf8")) };
  }
  const { mtimeMs: _, ...change } = file;
  return change;
}

// Keep control characters and backticks in filenames out of Markdown structure.
function label(path: string): string {
  return JSON.stringify(path).slice(1, -1).replaceAll("`", "\\u0060");
}

function markdownEntry(entry: Entry): string {
  const change = "hunks" in entry;
  const text = change ? entry.header + entry.hunks.join("") : entry.content;
  const lang = change ? "diff" : (/\.([a-z0-9]+)$/i.exec(entry.path)?.[1] ?? "");
  let width = 3;
  for (const run of text.matchAll(/`{3,}/g)) width = Math.max(width, run[0].length + 1);
  const fence = "`".repeat(width);
  const end = text.endsWith("\n") ? "" : "\n";
  return `\n### \`${label(entry.path)}\`\n\n${fence}${lang}\n${text}${end}${fence}\n`;
}

function skippedLine(path: string): string {
  return `- \`${label(path)}\`\n`;
}

interface Report {
  tree: string;
  files: Entry[];
  summary: { included: number; skippedCount: number; skipped: string[]; unlisted: number };
}

function render(report: Report, format: Format, diff?: string): string {
  const { tree, files, summary } = report;
  if (format === "json") {
    return `${JSON.stringify({ mode: diff ? "diff" : "files", diff, ...report })}\n`;
  }
  const title = diff ? `# diffpack — diff \`${label(diff)}\`` : "# diffpack";
  const titleTree = `${title}\n\n## Tree\n\n\`\`\`text\n${tree}\n\`\`\`\n\n`;
  const sections = files.map(markdownEntry).join("");
  const heading = summary.skippedCount ? "Truncation summary" : "Summary";
  const counts = `Included: ${summary.included} | Skipped: ${summary.skippedCount}\n`;
  const omitted = summary.unlisted ? `… ${summary.unlisted} skipped paths not listed.\n` : "";
  return `${titleTree}## ${diff ? "Changes" : "Files"}\n${sections}\n## ${heading}\n\n${counts}${summary.skipped.map(skippedLine).join("")}${omitted}`;
}

function newRows(path: string, tree: Map<string, string>): Map<string, string> {
  const rows = new Map<string, string>();
  const parts = path.split("/");
  let prefix = "";
  for (const [depth, part] of parts.entries()) {
    const suffix = depth < parts.length - 1 ? "/" : "";
    prefix += part + suffix;
    if (!tree.has(prefix)) rows.set(prefix, `\n${"  ".repeat(depth + 1)}${label(part)}${suffix}`);
  }
  return rows;
}

/**
 * Select whole files greedily. Measure the serialized parts and a fresh, small
 * envelope, not the entire growing document on each iteration. A large file
 * cannot block a later, smaller one. Reserve space for counts before path names.
 */
export function packWithStats(root: string, options: PackOptions = {}) {
  const { format = "markdown", diff, exclude } = options;
  const limit = resolveLimit(options);
  const filter = pathFilter(options);
  const json = format === "json";
  const candidates = rank(
    diff === undefined
      ? scanDirectory(root, exclude, filter)
      : readGitDiff(root, diff, exclude, filter),
  );
  const tree = new Map<string, string>();
  const files: Entry[] = [];
  const omitted: string[] = [];
  const skipped: string[] = [];

  function summary(included: number, listed: string[]) {
    const skippedCount = candidates.length - included;
    return { included, skippedCount, skipped: listed, unlisted: skippedCount - listed.length };
  }

  function overhead(included: number, listed: number): number {
    const counts = summary(included, []);
    counts.unlisted -= listed;
    return Buffer.byteLength(render({ tree: ".", files: [], summary: counts }, format, diff));
  }

  // Include one JSON separator per path, then remove the first when measuring a list.
  function pathBytes(path: string): number {
    return json
      ? Buffer.byteLength(JSON.stringify(path)) + 1
      : Buffer.byteLength(skippedLine(path));
  }

  // Budget for the skipped names too, without letting a very large directory
  // consume the entire pack. If every file fits, no space stays reserved.
  let remainingNames = candidates.reduce((sum, file) => sum + pathBytes(file.path), 0);
  let used = 0;
  for (const candidate of candidates) {
    const included = files.length + 1;
    const remaining = candidates.length - included;
    const nameBytes = pathBytes(candidate.path);
    const fullList =
      overhead(included, remaining) + remainingNames - nameBytes - (json && remaining ? 1 : 0);
    const shortList = overhead(included, 0) + Math.floor(limit / 10);
    const base = used + Math.min(fullList, shortList);
    // Short secrets can grow and long ones can shrink. Measure the masked entry.
    // Bound speculative reads of oversized files, even with a tiny remaining budget.
    if (base > limit || ("size" in candidate && candidate.size > Math.max(limit, 64 * 1024))) {
      omitted.push(candidate.path);
      continue;
    }
    const rows = newRows(candidate.path, tree);
    const addition = [...rows.values()].join("");
    const rowSize = json
      ? Buffer.byteLength(JSON.stringify(addition)) - 2
      : Buffer.byteLength(addition);
    // When even the empty entry will not fit, avoid reopening or screening the file.
    if ("size" in candidate && candidate.size > limit - base) {
      const empty = { path: candidate.path, content: "" };
      const minimum = json
        ? Buffer.byteLength(JSON.stringify(empty))
        : Buffer.byteLength(markdownEntry(empty));
      if (base + rowSize + minimum > limit) {
        omitted.push(candidate.path);
        continue;
      }
    }
    const entry = item(root, candidate);
    const itemSize = json
      ? Buffer.byteLength(JSON.stringify(entry)) + (files.length ? 1 : 0)
      : Buffer.byteLength(markdownEntry(entry));
    if (base + rowSize + itemSize > limit) {
      omitted.push(candidate.path);
      continue;
    }
    for (const [key, row] of rows) tree.set(key, row);
    files.push(entry);
    remainingNames -= nameBytes;
    used += rowSize + itemSize;
  }

  // A large omitted patch can otherwise disappear behind dozens of tiny paths.
  // Order only the omissions, leaving file selection and tree ranking unchanged.
  let largestSkippedPatch: { path: string; hunkBytes: number } | undefined;
  if (diff && omitted.length) {
    const sizes = new Map<string, number>();
    for (const c of candidates) {
      if ("hunks" in c)
        sizes.set(
          c.path,
          c.hunks.reduce((n, h) => n + Buffer.byteLength(h), 0),
        );
    }
    omitted.sort((a, b) => (sizes.get(b) ?? 0) - (sizes.get(a) ?? 0));
    const largest = omitted[0];
    if (largest !== undefined)
      largestSkippedPatch = { path: largest, hunkBytes: sizes.get(largest) ?? 0 };
  }
  const allNames = remainingNames - (json && omitted.length ? 1 : 0);
  if (used + allNames + overhead(files.length, omitted.length) <= limit) {
    for (const path of omitted) skipped.push(path);
  } else {
    for (const path of omitted) {
      const size = pathBytes(path) - (json && !skipped.length ? 1 : 0);
      if (used + size + overhead(files.length, skipped.length + 1) <= limit) {
        skipped.push(path);
        used += size;
      }
    }
  }

  const rows = [...tree.keys()]
    .sort()
    .map((key) => tree.get(key))
    .join("");
  const output = render(
    { tree: `.${rows}`, files, summary: summary(files.length, skipped) },
    format,
    diff,
  );
  const bytes = Buffer.byteLength(output);
  const estimatedTokens = estimateTokens(output);
  if (bytes > limit) {
    const target =
      options.maxBytes === undefined
        ? `--budget is too small for the ${format} structure and summary. Increase it to at least ${estimatedTokens}.`
        : `--max-bytes is too small for the ${format} structure and summary. Increase it to at least ${bytes}.`;
    throw new Error(target);
  }
  const stats = {
    bytes,
    limit,
    estimatedTokens,
    included: files.length,
    skipped: omitted.length,
    unlisted: omitted.length - skipped.length,
    ...(largestSkippedPatch ? { largestSkippedPatch } : {}),
  };
  return { output, stats };
}

export function pack(root: string, options: PackOptions = {}): string {
  return packWithStats(root, options).output;
}
