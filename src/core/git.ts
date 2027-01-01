import { spawnSync } from "node:child_process";

/** Local, non-interactive Git. No shell, pager or inherited repository selection. */
export function git(root: string, args: string[], input?: string): Buffer {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    LC_ALL: "C",
    GIT_TERMINAL_PROMPT: "0",
    GIT_NO_LAZY_FETCH: "1",
  };
  for (const key of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_EXTERNAL_DIFF",
    "GIT_DIFF_OPTS",
  ]) {
    delete env[key];
  }

  const result = spawnSync(
    "git",
    ["--no-pager", "--no-optional-locks", "-c", "core.fsmonitor=false", ...args],
    {
      cwd: root,
      env,
      input,
      shell: false,
      windowsHide: true,
      maxBuffer: 128 * 1024 * 1024,
    },
  );
  if (result.error) {
    const code = (result.error as NodeJS.ErrnoException).code;
    if (code === "ENOBUFS")
      throw new Error("Git output exceeds 128 MiB. Select a smaller directory.");
    if (code === "ENOENT")
      throw new Error("Git is required for this repository. Install Git and retry.");
    throw result.error;
  }
  // Both commands use status 1 for no matches.
  if (
    result.status !== 0 &&
    !((args[0] === "check-ignore" || args[0] === "grep") && result.status === 1)
  ) {
    throw new Error(result.stderr.toString().trim() || `git ${args[0]} failed`);
  }
  return result.stdout;
}

/** Include tracked files in the ignore check too. Prefix literal names to avoid pathspec magic. */
export function ignoredByGit(root: string, paths: string[]): Set<string> {
  if (!paths.length) return new Set();
  const input = `${paths.map((path) => `./${path}`).join("\0")}\0`;
  const output = git(root, ["check-ignore", "--no-index", "-z", "--stdin"], input);
  return new Set(
    output
      .toString()
      .split("\0")
      .filter(Boolean)
      .map((name) => name.slice(2)),
  );
}
