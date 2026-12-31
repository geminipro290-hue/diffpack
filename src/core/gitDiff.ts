import { isUtf8 } from "node:buffer";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { git, ignoredByGit } from "./git.js";
import { excludedPath, hasBinaryControls } from "./scanner.js";

export interface Change {
  path: string;
  oldPath?: string;
  status: string;
  header: string;
  /** Each hunk starts with its @@ range. Concatenation with header reconstructs the patch. */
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
function parseChanges(output: Buffer): Change[] {
  if (!output.length) return [];
  const boundary = output.indexOf("\0\0");
  if (boundary < 0) throw new Error("Unexpected Git diff metadata.");
  const raw = output.subarray(0, boundary);
  if (!isUtf8(raw)) throw new Error("Git returned a filename that is not UTF-8.");
  const fields = raw.toString().split("\0");
  const changes: Change[] = [];
  let start = boundary + 2;
  let index = 0;
  while (index < fields.length) {
    const info = fields[index++] ?? "";
    const status = info.split(" ").at(-1)?.[0];
    const from = fields[index++];
    const renamed = status === "R" || status === "C";
    const path = renamed ? fields[index++] : from;
    if (!info.startsWith(":") || !status || !from || !path || status === "U") {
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
      excludedPath(from) ||
      excludedPath(path) ||
      !isUtf8(block)
    )
      continue;
    const patch = block.toString();
    if (/^Binary files .* differ$/m.test(patch) || hasBinaryControls(patch)) continue;
    const [header = "", ...hunks] = patch.split(/(?=^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@)/m);
    changes.push({ path, ...(renamed ? { oldPath: from } : {}), status, header, hunks });
  }
  if (start !== output.length) throw new Error("Git patch and path counts do not match.");
  return changes;
}

/** Match git diff, git diff --cached, or git diff <verified commit>, scoped to root. */
export function readGitDiff(root: string, mode: string, exclude?: string): GitFile[] {
  const output = git(root, [
    "diff",
    "--raw",
    "-z",
    "--patch",
    "--relative",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--find-renames",
    // A file ↔ symlink change has one raw record but two patches. Exclude both.
    "--diff-filter=t",
    "--ignore-submodules=all",
    "--unified=3",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    ...comparison(root, mode),
    "--",
    ".",
  ]);
  const changes = parseChanges(output);
  const names = changes.flatMap(({ path, oldPath }) => (oldPath ? [oldPath, path] : [path]));
  const ignored = ignoredByGit(root, names);
  if (exclude) ignored.add(exclude);
  return changes
    .filter(({ path, oldPath }) => !ignored.has(path) && !(oldPath && ignored.has(oldPath)))
    .map((change) => ({
      ...change,
      mtimeMs: lstatSync(join(root, change.path), { throwIfNoEntry: false })?.mtimeMs ?? 0,
    }));
}
