import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, type TestContext } from "vitest";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

export function fixture(repository = false) {
  const root = mkdtempSync(join(tmpdir(), "diffpack test "));
  roots.push(root);
  const file = (name: string) => join(root, name);
  function write(name: string, contents: string | Buffer = name) {
    mkdirSync(dirname(file(name)), { recursive: true });
    writeFileSync(file(name), contents);
  }
  function git(...args: string[]) {
    return execFileSync(
      "git",
      [
        "-c",
        "user.name=diffpack test",
        "-c",
        "user.email=fixture@example.invalid",
        "-c",
        "commit.gpgSign=false",
        "-c",
        "core.autocrlf=false",
        ...args,
      ],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
  }
  function commit() {
    git("add", "-A");
    git("commit", "-qm", "fixture");
  }
  if (repository) {
    git("init", "-q");
    git("symbolic-ref", "HEAD", "refs/heads/main");
    git("config", "core.autocrlf", "false");
    git("config", "core.excludesFile", file(".git/empty-global-excludes"));
  }
  return { root, file, write, git, commit };
}

// Try the actual operation. Windows machines with permission run the same assertions.
export function testLink(
  { skip }: TestContext,
  target: string,
  path: string,
  type: "file" | "dir" = "file",
) {
  try {
    symlinkSync(target, path, type);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code && ["EPERM", "EACCES", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"].includes(code)) {
      const reason = `${type} symlink creation unavailable on ${process.platform} (${code})`;
      skip(reason);
    }
    throw error;
  }
}
