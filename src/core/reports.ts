import { closeSync, lstatSync, openSync, readSync } from "node:fs";
import { git } from "./git.js";

// Recognize the existing wire formats without relying on a filename or adding
// bytes to every report. Keep false positives narrow (README starts with the title too).
export function reportPrefix(text: string): boolean {
  const start = text.slice(0, 4096).replace(/^\uFEFF/, "");
  return (
    /^# diffpack(?: — diff `[^\r\n]*`)?\r?\n\r?\n## Tree\r?\n\r?\n```text\r?\n\.(?:\r?\n|$)/.test(
      start,
    ) || /^\{"mode":(?:"files"|"diff","diff":"(?:[^"\\]|\\.)*"),"tree":"\.(?:\\n|",")/.test(start)
  );
}

export function reportFile(path: string): boolean {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return false;
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.allocUnsafe(4096);
    return reportPrefix(buf.toString("utf8", 0, readSync(fd, buf)));
  } finally {
    closeSync(fd);
  }
}

// A staged or committed blob may differ from the current worktree and the first
// hunk may start far below the signature. Ask Git for matching header fragments,
// never the full blob contents. Only validated object IDs are passed as revisions.
export function reportBlobs(root: string, ids: readonly string[]): Set<string> {
  const reports = new Set<string>();
  const blobs = [...new Set(ids.filter((id) => !/^0+$/.test(id)))];
  if (blobs.some((id) => !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)))
    throw new Error("Unexpected Git blob ID.");
  const titles = new Set<string>();
  const tree = new Set<string>();
  // Stay well below the Windows command line limit even with 64-character IDs.
  for (let i = 0; i < blobs.length; i += 200) {
    const matches = git(root, [
      "grep",
      "--full-name",
      "--no-color",
      "--no-textconv",
      "--no-heading",
      "--no-break",
      "--no-column",
      "-n",
      "-z",
      "-I",
      "--max-count=3",
      "--only-matching",
      "-E",
      "-e",
      '^(\uFEFF)?(# diffpack|[{]"mode":("files","tree":"[.]|"diff","diff":"))',
      "-e",
      "^## Tree",
      "-e",
      "^```text",
      ...blobs.slice(i, i + 200),
      "--",
    ]).toString();
    for (const line of matches.split("\n")) {
      if (!line) continue;
      const [oid, n, fragment] = line.split("\0");
      if (!oid || !n || !fragment || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid))
        throw new Error("Unexpected Git report metadata.");
      const part = fragment.replace(/^\uFEFF|\r$/g, "");
      if (n === "1" && part.startsWith("{")) reports.add(oid);
      if (n === "1" && part === "# diffpack") titles.add(oid);
      if (n === "3" && part === "## Tree") tree.add(oid);
      if (n === "5" && part === "```text" && titles.has(oid) && tree.has(oid)) reports.add(oid);
    }
  }
  return reports;
}

// Require more than a matching prefix before allowing explicit replacement.
export function completeReport(text: string): boolean {
  if (!reportPrefix(text)) return false;
  const clean = text.replace(/^\uFEFF/, "");
  if (clean.startsWith("#")) {
    return (
      /\r?\n## (?:Files|Changes)\r?\n/.test(clean) &&
      /\r?\n## (?:Truncation summary|Summary)\r?\n\r?\nIncluded: \d+ \| Skipped: \d+\r?\n(?:- `[^`\r\n]*`\r?\n)*(?:… \d+ skipped paths not listed\.\r?\n)?$/.test(
        clean,
      )
    );
  }
  try {
    const report = JSON.parse(clean);
    return (
      Object.keys(report).join(",") ===
        (report.mode === "files" ? "mode,tree,files,summary" : "mode,diff,tree,files,summary") &&
      Array.isArray(report.files) &&
      report.summary?.included === report.files.length &&
      Array.isArray(report.summary.skipped) &&
      Number.isSafeInteger(report.summary.unlisted) &&
      report.summary.skippedCount === report.summary.skipped.length + report.summary.unlisted
    );
  } catch {
    return false;
  }
}
