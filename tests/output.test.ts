import { spawnSync } from "node:child_process";
import { linkSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { saveReport } from "../src/core/output.js";
import { pack } from "../src/core/packer.js";
import { completeReport } from "../src/core/reports.js";
import { fixture } from "./fixture.js";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
function run(cwd: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
  if (r.error) throw r.error;
  return r;
}
const formats = ["markdown", "json"] as const;
const contents = (path: string) => readFileSync(path, "utf8");

test("ordinary files are preserved by default and even with --force", () => {
  const { root, write, file } = fixture();
  write("notes.md", "irreplaceable notes");
  for (const flags of [[], ["--force"]]) {
    const r = run(root, "--out", "notes.md", ...flags);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("--force");
    expect(contents(file("notes.md"))).toBe("irreplaceable notes");
    expect(readdirSync(root)).toEqual(["notes.md"]);
  }
}, 20000);

test("force requires a destination and never bypasses a protected name", () => {
  const { root, write, file } = fixture();
  const report = pack(root);
  write(".env", report);
  expect(run(root, "--force").status).toBe(1);
  expect(run(root, "--force", "--out", ".env").status).toBe(1);
  expect(contents(file(".env"))).toBe(report);
}, 20000);

test("force rejects directories, incomplete lookalikes and hard-linked files", () => {
  const { root, write, file } = fixture();
  const report = pack(root);
  write("partial", "# diffpack\n\n## Tree\n\n```text\n.\n");
  write("real", report);
  write("notes.md", `${report}Unrelated notes\n`);
  expect(() => saveReport(file("notes.md"), report, true)).toThrow();
  expect(contents(file("notes.md"))).toContain("Unrelated notes");
  linkSync(file("real"), file("alias"));
  for (const dest of [root, file("partial"), file("alias")]) {
    expect(() => saveReport(dest, report, true)).toThrow();
  }
  expect(contents(file("real"))).toBe(report);
  expect(contents(file("partial"))).not.toEqual(report);
});

for (const format of formats) {
  test(`${format} reports require explicit replacement, keeping the previous report when packing fails`, () => {
    const { root, write, file } = fixture();
    write("one.ts", "first version");
    const args = ["--format", format, "--out", "a report.txt"];
    expect(run(root, ...args).status).toBe(0);
    const path = file("a report.txt");
    const first = contents(path);
    expect(completeReport(first)).toBe(true);
    write("one.ts", "second version");
    expect(run(root, ...args).status).toBe(1);
    expect(run(root, ...args, "--force", "--max-bytes", "4").status).toBe(1);
    expect(contents(path)).toBe(first);
    const replace = run(root, ...args, "--force");
    expect(replace.status).toBe(0);
    expect(replace.stdout + replace.stderr).toBe("");
    expect(contents(path)).toContain("second version");
    expect(contents(path)).not.toMatch(/first version|a report/);
    expect(readdirSync(root).some((n) => n.endsWith(".tmp"))).toBe(false);
  }, 30000);

  test(`renamed ${format} file and diff reports cannot be re-included by name or glob`, () => {
    const src = fixture(true);
    src.write("input.ts", "PRIOR_CONTENT");
    src.git("add", "-A");
    const { root, write, file } = fixture();
    const old = pack(src.root, { format });
    const changes = pack(src.root, { format, diff: "staged" });
    expect(completeReport(old)).toBe(true);
    expect(completeReport(changes)).toBe(true);
    write("report", old);
    renameSync(file("report"), file("cache.dat"));
    write("output.txt", `\uFEFF${changes.replaceAll("\n", "\r\n")}`);
    write("README.md", "# diffpack\n\nReal documentation");
    write("example.json", '{"mode":"files","data":12}');
    const packed = pack(root, { includes: ["**"], format: "json" });
    expect(packed).not.toMatch(/PRIOR_CONTENT|cache\.dat|output\.txt/);
    expect(packed).toContain("Real documentation");
    expect(packed).toContain("example.json");
    expect(JSON.parse(packed).summary.included).toBe(2);
  }, 20000);

  test(`${format} report additions and deletions stay out of Git output while real edits remain`, () => {
    const src = fixture();
    src.write("x.ts", "PRIOR_CONTENT");
    const old = pack(src.root, { format });
    const { root, write, git, commit } = fixture(true);
    write("gone.txt", old);
    write("public.ts", "before\n");
    commit();
    git("rm", "-q", "gone.txt");
    write("public.ts", "after\n");
    git("add", "-A");
    expect(pack(root, { diff: "staged" })).not.toMatch(/PRIOR_CONTENT|gone\.txt/);
    git("commit", "-qm", "removal");
    write("new.txt", old);
    write("public.ts", "newer\n");
    git("add", "-A");
    write("new.txt", "ordinary working copy");
    const text = pack(root, { diff: "staged", format: "json" });
    expect(text).not.toMatch(/PRIOR_CONTENT|new\.txt/);
    expect(text).toContain("+newer");
  }, 25000);
}

test("a partial staged edit to a report cannot leak through a later working copy change", () => {
  const src = fixture();
  src.write("stuff", `${"x\n".repeat(15)}INITIAL\n`);
  const { root, write, git, commit } = fixture(true);
  const old = pack(src.root);
  write("report.txt", old);
  commit();
  write("report.txt", old.replace("INITIAL", "PRIOR_CONTENT"));
  git("add", "report.txt");
  write("report.txt", "independent edit\n");
  expect(pack(root, { diff: "staged" })).not.toMatch(/PRIOR_CONTENT|report\.txt/);
}, 20000);

test("a current report cannot suppress unrelated staged code", () => {
  const { root, write, git } = fixture(true);
  write("source.md", "legitimate staged text\n");
  git("add", "source.md");
  write("source.md", pack(fixture().root));
  expect(pack(root, { diff: "staged" })).toContain("legitimate staged text");
}, 20000);

test("subdirectory Git packs also exclude renamed diff reports from committed and unstaged edits", () => {
  const src = fixture(true);
  src.write("app.ts", "PREVIOUS_CONTENT\n");
  src.git("add", "-A");
  const report = pack(src.root, { diff: "staged" });
  const { file, write, git, commit } = fixture(true);
  write("module/document.txt", report);
  write("module/note.txt", "before");
  commit();
  git("checkout", "-qb", "next");
  git("mv", "module/document.txt", "module/moved.txt");
  write("module/note.txt", "after");
  commit();
  const branch = pack(file("module"), { diff: "main" });
  expect(branch).not.toMatch(/document\.txt|moved\.txt|PREVIOUS_CONTENT/);
  expect(branch).toContain("after");
  write("module/moved.txt", "current work");
  write("module/note.txt", report);
  const unstaged = pack(file("module"), { diff: "unstaged" });
  expect(unstaged).not.toMatch(/note\.txt|moved\.txt|PREVIOUS_CONTENT/);
}, 30000);
