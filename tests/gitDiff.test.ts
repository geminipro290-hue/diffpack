import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { readGitDiff } from "../src/core/gitDiff.js";
import { pack } from "../src/core/packer.js";
import { estimateTokens } from "../src/core/tokenizer.js";
import { fixture } from "./fixture.js";

test("distinguishes staged and unstaged changes to the same file", () => {
  const { root, write, git, commit } = fixture(true);
  write("a.ts", "base\n");
  commit();
  write("a.ts", "index\n");
  git("add", "a.ts");
  write("a.ts", "worktree\n");
  write("untracked.ts");
  const staged = readGitDiff(root, "staged");
  const unstaged = readGitDiff(root, "unstaged");
  expect(staged).toHaveLength(1);
  expect(unstaged).toHaveLength(1);
  expect(staged[0]).toMatchObject({
    path: "a.ts",
    status: "M",
    hunks: ["@@ -1 +1 @@\n-base\n+index\n"],
  });
  expect(unstaged[0]?.hunks).toEqual(["@@ -1 +1 @@\n-index\n+worktree\n"]);
});

test("branch mode includes committed, staged and unstaged edits and scopes a subdirectory", () => {
  const { root, write, git, file, commit } = fixture(true);
  write("src/committed.ts", "before");
  write("src/unstaged.ts", "before");
  write("outside.ts", "before");
  commit();
  git("checkout", "-qb", "feature");
  write("src/committed.ts", "after");
  write("outside.ts", "after");
  commit();
  write("src/staged.ts");
  git("add", "src/staged.ts");
  write("src/unstaged.ts", "edited");
  expect(readGitDiff(file("src"), "main").map((change) => change.path)).toEqual([
    "committed.ts",
    "staged.ts",
    "unstaged.ts",
  ]);
  expect(readGitDiff(root, "main")).toHaveLength(4);
});

test("returns unified hunks without splitting on lines in the changed text", () => {
  const { root, write, commit } = fixture(true);
  const lines = Array.from({ length: 40 }, (_, i) => `const n = ${i};`);
  write("file name.ts", lines.join("\n"));
  commit();
  lines[0] = "diff --git a/not b/another";
  lines[39] = "@@ -1 +2 @@";
  write("file name.ts", lines.join("\n"));
  const [change] = readGitDiff(root, "unstaged");
  expect(change?.path).toBe("file name.ts");
  expect(change?.hunks).toHaveLength(2);
  expect(change?.hunks[0]).toContain("+diff --git a/not b/another");
  expect(change?.hunks[1]).toContain("+@@ -1 +2 @@");
  expect(change?.hunks[1]).toContain("No newline at end of file");
  expect(change?.header).not.toContain("@@");
});

test("staged additions work before the initial commit and clean diffs are empty", () => {
  const { root, write, git, commit } = fixture(true);
  write("new file.ts", "new\n");
  git("add", ".");
  expect(readGitDiff(root, "staged")[0]).toMatchObject({ path: "new file.ts", status: "A" });
  commit();
  expect(readGitDiff(root, "staged")).toEqual([]);
  expect(readGitDiff(root, "unstaged")).toEqual([]);
  expect(JSON.parse(pack(root, { diff: "main", format: "json" })).files).toEqual([]);
});

test("preserves exact rename paths, deleted paths and Unicode", () => {
  const { root, write, commit, git } = fixture(true);
  const name = process.platform === "win32" ? "new 名.ts" : "new 名\tpart\nfile.ts";
  write("old name.ts", "keep this");
  write("deleted.ts", "removed\n");
  commit();
  git("mv", "old name.ts", name);
  git("rm", "-q", "deleted.ts");
  const changes = readGitDiff(root, "staged");
  expect(changes).toHaveLength(2);
  expect(changes).toContainEqual(
    expect.objectContaining({ path: name, oldPath: "old name.ts", status: "R", hunks: [] }),
  );
  expect(changes).toContainEqual(
    expect.objectContaining({
      status: "D",
      path: "deleted.ts",
      hunks: ["@@ -1 +0,0 @@\n-removed\n"],
    }),
  );
});

test("diff excludes ignored tracked files, ignored renames, binary data, images, lockfiles and output", () => {
  const { root, write, commit, git } = fixture(true);
  for (const name of [
    "private.ts",
    "input.txt",
    "dist/result.ts",
    "output.md",
    "package-lock.json",
    "logo.svg",
    "ok.ts",
    "notes.local",
  ]) {
    write(name, "old\n");
  }
  write("hidden.ts", "move this file\n");
  commit();
  git("mv", "hidden.ts", "renamed.ts");
  for (const name of [
    "private.ts",
    "dist/result.ts",
    "output.md",
    "package-lock.json",
    "logo.svg",
    "ok.ts",
    "notes.local",
  ]) {
    write(name, "new\n");
  }
  write("input.txt", Buffer.from([0, 1, 2]));
  write(".gitignore", "private.ts\nhidden.ts\n");
  write(".git/info/exclude", "*.local\n");
  expect(readGitDiff(root, "main", "output.md").map((change) => change.path)).toEqual(["ok.ts"]);
});

test("diff disables external programs and treats revision input as data", () => {
  const { root, write, git, file, commit } = fixture(true);
  write("file.ts", "original");
  write(".gitattributes", "*.ts diff=custom\n");
  commit();
  git("config", "diff.external", "nonexistent-diffpack-external");
  git("config", "diff.custom.textconv", "nonexistent-diffpack-textconv");
  write("file.ts", "changed");
  expect(readGitDiff(root, "main")[0]?.hunks.join("")).toContain("+changed");
  for (const ref of [
    "--output=MARKER",
    "main;touch MARKER",
    "main;echo>MARKER",
    "missing-branch",
    "",
  ]) {
    expect(() => readGitDiff(root, ref)).toThrow();
  }
  expect(existsSync(file("MARKER"))).toBe(false);
});

test("diff output obeys the same budget and includes whole patches only", () => {
  const { root, write, commit } = fixture(true);
  write("large.ts", "old\n");
  write("small.ts", "old\n");
  commit();
  write("large.ts", "x".repeat(8000));
  write("small.ts", "small\n");
  const options = { budget: 240, diff: "unstaged" };
  const json = pack(root, { ...options, format: "json" });
  const md = pack(root, options);
  expect(estimateTokens(json)).toBeLessThanOrEqual(options.budget);
  expect(estimateTokens(md)).toBeLessThanOrEqual(options.budget);
  expect(JSON.parse(json)).toMatchObject({
    diff: "unstaged",
    mode: "diff",
    summary: { skipped: ["large.ts"], included: 1 },
    files: [{ path: "small.ts", status: "M", hunks: ["@@ -1 +1 @@\n-old\n+small\n"] }],
  });
  expect(md).toContain("```diff");
  expect(md).toContain("+small");
  expect(md).toContain("large.ts");
  expect(md).not.toContain("xxxxxx");
});

test("fails explicitly outside a Git working tree", () => {
  expect(() => readGitDiff(fixture().root, "unstaged")).toThrow();
});

test("type changes do not misalign neighboring text patches", () => {
  const { root, write, git, commit } = fixture(true);
  write("a.txt", "base\n");
  write("b.txt", "before\n");
  commit();
  write("target.txt", "base\n");
  write("b.txt", "after\n");
  git("add", "b.txt", "target.txt");
  // Stage Git's symlink mode directly. This works even without OS link privileges.
  write(".git/link-target", "target.txt");
  const oid = git("hash-object", "-w", ".git/link-target").trim();
  git("update-index", "--cacheinfo", `120000,${oid},a.txt`);
  expect(git("ls-files", "--stage", "a.txt")).toMatch(/^120000 /);
  const changes = readGitDiff(root, "staged");
  expect(changes.map((c) => c.path)).toEqual(["b.txt", "target.txt"]);
  expect(changes[0]?.hunks.join("")).toContain("-before\n+after\n");
  expect(changes[1]?.hunks.join("")).toContain("+base\n");
});
