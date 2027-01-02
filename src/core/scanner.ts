import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ignore from "ignore";
import { pathFilter } from "./filters.js";
import { ignoredByGit } from "./git.js";
import { isSensitivePath } from "./privacy.js";
import { inspectSource, type SourceSnapshot } from "./source.js";

export interface SourceFile extends SourceSnapshot {
  /** Slash-separated path, relative to the requested directory. */
  path: string;
}

const blocked =
  /^(?:\.git|node_modules|dist|build|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i;
const nonText =
  /\.(?:apng|avif|bmp|cur|gif|heic|heif|ico|jpe?g|jfif|jxl|png|psd|svgz?|tiff?|webp|pdf|zip|gz|bz2|xz|7z|rar|jar|class|wasm|exe|dll|so|bin|o|a|woff2?|ttf|otf|mp[34]|wav|webm|mov|avi)$/i;

export function excludedPath(path: string): boolean {
  return (
    isSensitivePath(path) ||
    path.split("/").some((part) => blocked.test(part) || part === "..") ||
    nonText.test(path)
  );
}

function rulesAt(path: string): string {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, "utf8") : "";
}

function hasRepository(root: string): boolean {
  for (let dir = root; ; dir = dirname(dir)) {
    const marker = join(dir, ".git");
    const stat = lstatSync(marker, { throwIfNoEntry: false });
    if (
      stat?.isFile() ||
      (stat?.isDirectory() && lstatSync(join(marker, "HEAD"), { throwIfNoEntry: false }))
    )
      return true;
    if (dir === dirname(dir)) return false;
  }
}

type Scope = { base: string; rules: ReturnType<typeof ignore> };
type Directory = { prefix: string; scopes: Scope[] };

// In standalone trees, each nested .gitignore has its own relative base. A matching
// child negation overrides an ancestor rule. Excluded directories are never entered.
function ignoredInFolder(scopes: Scope[], path: string): boolean {
  for (const { base, rules } of scopes) {
    const match = rules.test(path.slice(base.length));
    if (match.ignored || match.unignored) return match.ignored;
  }
  return false;
}

export function scanDirectory(
  directory: string,
  exclude?: string,
  filter = pathFilter(),
): SourceFile[] {
  const root = resolve(directory);
  if (isSensitivePath(root)) return [];
  const useGit = hasRepository(root);
  const files: SourceFile[] = [];
  const buffer = Buffer.allocUnsafe(64 * 1024);
  let level: Directory[] = [{ prefix: "", scopes: [] }];

  // Batch native ignore checks by depth, so they prune subtrees before readdir.
  while (level.length) {
    const entries: { path: string; scopes: Scope[]; directory: boolean }[] = [];
    for (const { prefix, scopes: inherited } of level) {
      const dir = join(root, prefix);
      let scopes = inherited;
      if (!useGit) {
        const excludeRules = prefix ? "" : rulesAt(join(root, ".git/info/exclude"));
        const local = rulesAt(join(dir, ".gitignore"));
        if (local || excludeRules) {
          const rules = ignore({ ignorecase: process.platform === "win32" })
            .add(excludeRules)
            .add(local);
          scopes = [{ base: prefix, rules }, ...inherited];
        }
      }
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() && !entry.isDirectory()) continue;
        const name = prefix + entry.name;
        if (
          name === exclude ||
          isSensitivePath(name) ||
          blocked.test(entry.name) ||
          (entry.isFile() && nonText.test(name))
        )
          continue;
        const path = entry.isDirectory() ? `${name}/` : name;
        if (entry.isDirectory() ? filter.excluded(path) : !filter.accepts(name)) continue;
        if (!useGit && ignoredInFolder(scopes, path)) continue;
        entries.push({ path, scopes, directory: entry.isDirectory() });
      }
    }
    const ignored = useGit
      ? ignoredByGit(
          root,
          entries.map((entry) => entry.path),
        )
      : new Set<string>();
    level = [];
    for (const { path, scopes, directory } of entries) {
      if (ignored.has(path)) continue;
      if (directory) {
        level.push({ prefix: path, scopes });
        continue;
      }
      const snapshot = inspectSource(join(root, path), buffer);
      if (snapshot) files.push({ path, ...snapshot });
    }
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
