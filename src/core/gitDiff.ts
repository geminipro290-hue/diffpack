import { isUtf8 } from "node:buffer";
import { existsSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";
import { type PathFilter, pathFilter } from "./filters.js";
import { git, ignoredByGit } from "./git.js";
import { isSensitivePath } from "./privacy.js";
import { redactPatch } from "./redaction.js";
import { reportBlobs, reportFile } from "./reports.js";
import { excludedPath } from "./scanner.js";
import { hasBinaryControls } from "./source.js";

export interface Change {
  path: string;
  oldPath?: string;
  status: string;
  header: string;
  /** Each hunk starts with its @@ range. Redacted review copies may withhold all hunks. */
  hunks: string[];
}

export interface GitFile extends Change {
  mtimeMs: number;
}

function comparison(root: string, mode: string): string[] {
  if (mode === "staged") return ["--cached"];
  if (mode === "unstaged") return [];
  if (!mode || mode.startsWith("-") || /\s/.test(mode) || mode.includes("\0")) {
    throw new Error("Expected staged, unstaged or a valid Git revision for --diff.");
  }
  // A revision never reaches git diff as a pathspec or an option.
  const oid = git(root, ["rev-parse", "--verify", "--end-of-options", `${mode}^{commit}`])
    .toString()
    .trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)) throw new Error("Invalid Git revision.");
  return [oid];
}

// --raw -z -p returns a NUL-delimited list of paths followed by patches in the
// same order. The raw names handle tabs, spaces, non-ASCII and rename pairs.
interface RawChange extends Change {
  before: string;
  after: string;
}
function parseChanges(output: Buffer, hidden: ReadonlySet<string>): RawChange[] {
  if (!output.length) return [];
  const boundary = output.indexOf("\0\0");
  if (boundary < 0) throw new Error("Unexpected Git diff metadata.");
  const raw = output.subarray(0, boundary);
  if (!isUtf8(raw)) throw new Error("Git returned a filename that is not UTF-8.");
  const fields = raw.toString().split("\0");
  const changes: RawChange[] = [];
  let start = boundary + 2;
  let index = 0;
  while (index < fields.length) {
    const info = fields[index++] ?? "";
    const [, , before, after, kind] = info.split(" ");
    const status = kind?.[0];
    const from = fields[index++];
    const renamed = status === "R" || status === "C";
    const path = renamed ? fields[index++] : from;
    if (!info.startsWith(":") || !before || !after || !status || !from || !path || status === "U") {
      throw new Error("Cannot parse this diff. Resolve unmerged paths first.");
    }
    const next = output.indexOf("\ndiff --git ", start);
    const end = next < 0 ? output.length : next + 1;
    const block = output.subarray(start, end);
    start = end;
    if (!block.subarray(0, 11).equals(Buffer.from("diff --git "))) {
      throw new Error("Git patch and path counts do not match.");
    }
    // Submodules, symlinks, images and Git-detected binary files are not text changes.
    if (
      /(?:^:| )(?:120000|160000) /.test(info) ||
      hidden.has(from) ||
      hidden.has(path) ||
      excludedPath(from) ||
      excludedPath(path) ||
      !isUtf8(block)
    )
      continue;
    const patch = block.toString();
    if (/^Binary files .* differ$/m.test(patch) || hasBinaryControls(patch)) continue;
    const [header = "", ...hunks] = patch.split(/(?=^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)/m);
    changes.push({
      before,
      after,
      path,
      ...(renamed ? { oldPath: from } : {}),
      status,
      header,
      hunks,
    });
  }
  if (start !== output.length) throw new Error("Git patch and path counts do not match.");
  return changes;
}

// A path-limited diff can show a rename across the boundary as just an add
// or delete. Inspect names only at repository scope to recover the missing side.
// Keep the patch request itself scoped to the selected directory.
function hiddenRenamePaths(root: string, common: string[], filter: PathFilter): Set<string> {
  const hidden = new Set<string>();
  if (existsSync(join(root, ".git"))) return hidden;
  const prefix = git(root, ["rev-parse", "--show-prefix"]).toString().replace(/\n$/, "");
  if (!prefix) return hidden;
  const raw = git(root, [
    ...common,
    "--no-relative",
    "--name-status",
    "-z",
    "--diff-filter=R",
    "--",
  ]);
  if (!raw.length) return hidden;
  if (!isUtf8(raw)) throw new Error("Git returned a filename that is not UTF-8.");
  const fields = raw.toString().split("\0");
  const pairs: [string, string][] = [];
  for (let i = 0; i < fields.length - 1; i += 3) {
    const from = fields[i + 1];
    const to = fields[i + 2];
    if (!fields[i]?.startsWith("R") || !from || !to)
      throw new Error("Invalid Git rename metadata.");
    if (from.startsWith(prefix) !== to.startsWith(prefix)) pairs.push([from, to]);
  }
  if (!pairs.length) return hidden;
  const top = git(root, ["rev-parse", "--show-toplevel"]).toString().replace(/\n$/, "");
  const ignored = ignoredByGit(top, pairs.flat());
  for (const [from, to] of pairs) {
    if (
      excludedPath(from) ||
      excludedPath(to) ||
      ignored.has(from) ||
      ignored.has(to) ||
      filter.excluded(from) ||
      filter.excluded(to)
    ) {
      const inside = from.startsWith(prefix) ? from : to;
      hidden.add(inside.slice(prefix.length));
    }
  }
  return hidden;
}

/** Match git diff, git diff --cached, or git diff <verified commit>, scoped to root. */
export function readGitDiff(
  root: string,
  mode: string,
  exclude?: string,
  filter = pathFilter(),
): GitFile[] {
  if (isSensitivePath(resolve(root))) return [];
  const common = [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--find-renames",
    "--ignore-submodules=all",
    ...comparison(root, mode),
  ];
  const hidden = hiddenRenamePaths(root, common, filter);
  const output = git(root, [
    ...common,
    "--raw",
    "--no-abbrev",
    "-z",
    "--patch",
    "--relative",
    // A file ↔ symlink change has one raw record but two patches. Exclude both.
    "--diff-filter=t",
    "--unified=3",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--",
    ".",
  ]);
  const changes = parseChanges(output, hidden).filter((c) => filter.accepts(c.path, c.oldPath));
  const names = changes.flatMap(({ path, oldPath }) => (oldPath ? [oldPath, path] : [path]));
  const ignored = ignoredByGit(root, names);
  if (exclude) ignored.add(exclude);
  const eligible = changes.filter(
    ({ path, oldPath }) => !ignored.has(path) && !(oldPath && ignored.has(oldPath)),
  );
  const reports = reportBlobs(
    root,
    eligible.flatMap((c) => [c.before, c.after]),
  );
  return eligible
    .filter(
      ({ path, status, before, after }) =>
        !reports.has(before) &&
        !reports.has(after) &&
        !(
          mode !== "staged" &&
          status !== "D" &&
          /^0+$/.test(after) &&
          reportFile(join(root, path))
        ),
    )
    .map(({ before: _old, after: _new, ...change }) => ({
      ...change,
      ...redactPatch(change.header, change.hunks),
      mtimeMs: lstatSync(join(root, change.path), { throwIfNoEntry: false })?.mtimeMs ?? 0,
    }));
}
