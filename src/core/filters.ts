import ignore from "ignore";

export interface FilterOptions {
  includes?: readonly string[];
  excludes?: readonly string[];
}

// Anchor every pattern at the selected root. Keep include and exclude sets
// separate so argument order cannot override an exclusion.
function rules(patterns: readonly string[], flag: string) {
  const result = ignore({ ignorecase: process.platform === "win32" });
  for (const raw of patterns) {
    const pattern = raw.replaceAll("\\", "/").replace(/^\.\//, "");
    if (
      !pattern.trim() ||
      pattern !== pattern.trim() ||
      /^[!#/]|^[a-z]:/i.test(pattern) ||
      /[\r\n\0]|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(pattern)
    ) {
      throw new Error(`${flag} requires a relative pattern without negation or parent traversal.`);
    }
    result.add(`/${pattern}`);
  }
  return result;
}

export function pathFilter({ includes = [], excludes = [] }: FilterOptions = {}) {
  const keep = rules(includes, "--include");
  const drop = rules(excludes, "--exclude");
  const excluded = (path: string) => excludes.length > 0 && drop.ignores(path);
  return {
    excluded,
    // A rename is one change. Either endpoint can select it, either can veto it.
    accepts(path: string, oldPath?: string) {
      if (excluded(path) || (oldPath && excluded(oldPath))) return false;
      return !includes.length || keep.ignores(path) || (!!oldPath && keep.ignores(oldPath));
    },
  };
}

export type PathFilter = ReturnType<typeof pathFilter>;
