import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, symlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { estimateTokens } from "../src/core/tokenizer.js";
import { fixture } from "./fixture.js";

const root = new URL("../", import.meta.url);

function execute(cwd: string, command: keyof typeof pkg.bin, ...args: string[]) {
  const entry = fileURLToPath(new URL(pkg.bin[command], root));
  const result = spawnSync(process.execPath, [entry, ...args], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

function run(command: keyof typeof pkg.bin, ...args: string[]) {
  return execute(process.cwd(), command, ...args);
}

test("--version prints the exact package version", () => {
  const { status, stdout, stderr } = run("diffpack", "--version");
  expect(status).toBe(0);
  expect(stderr).toBe("");
  expect(stdout.trim()).toBe(pkg.version);
});

test("--help shows usage and the supported options", () => {
  const { status, stdout, stderr } = run("diffpack", "--help");
  expect(status).toBe(0);
  expect(stderr).toBe("");
  expect(stdout).toContain("Usage: diffpack");
  expect(stdout).toContain("--help");
  expect(stdout).toContain("--version");
});

test("an unknown option reports a usage error on stderr", () => {
  const { status, stdout, stderr } = run("diffpack", "--unknown");
  expect(status).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toContain("diffpack --help");
});

test("both published entry points start with the Node.js shebang", () => {
  for (const entry of Object.values(pkg.bin)) {
    const contents = readFileSync(new URL(entry, root), "utf8");
    expect(contents).toMatch(/^#!\/usr\/bin\/env node\r?\n/);
  }
});

test("the MCP placeholder keeps stdout clear for the protocol", () => {
  const { status, stdout, stderr } = run("diffpack-mcp");
  expect(status).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toContain("not implemented");
});

test("without arguments the built CLI packs the current directory to stdout", () => {
  const { root, write } = fixture();
  write("app.ts", "const x = 1;");
  const result = execute(root, "diffpack");
  expect(result.status).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toContain("# diffpack");
  expect(result.stdout).toContain("const x = 1;");
});

test("--out replaces the previous file without including it and leaves stdout empty", () => {
  const { root, write, file } = fixture(true);
  write("target/source.ts", "const n = 1;");
  write("target/report file.json", "previous report");
  write("outside.ts", "outside");
  const args = [
    "target",
    "--out",
    "target/report file.json",
    "--format",
    "json",
    "--budget",
    "300",
  ];
  for (let i = 0; i < 2; i++) {
    const result = execute(root, "diffpack", ...args);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
    const raw = readFileSync(file("target/report file.json"), "utf8");
    expect(estimateTokens(raw)).toBeLessThanOrEqual(300);
    expect(JSON.parse(raw).files).toEqual([{ path: "source.ts", content: "const n = 1;" }]);
  }
});

test("failed packing leaves an old report untouched", () => {
  const { root, write, file } = fixture();
  write("report.md", "original");
  const result = execute(root, "diffpack", "--out", "report.md", "--budget", "1");
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("--budget");
  expect(readFileSync(file("report.md"), "utf8")).toBe("original");
});

test.skipIf(process.platform === "win32")("refuses to replace a symlink output", () => {
  const { root, write, file } = fixture();
  write("original.txt", "preserve me");
  symlinkSync(file("original.txt"), file("report.md"));
  const result = execute(root, "diffpack", "--out", "report.md");
  expect(result.status).toBe(1);
  expect(readFileSync(file("original.txt"), "utf8")).toBe("preserve me");
});

test("staged alias and --diff staged produce the same JSON in the built CLI", () => {
  const { root, write, git } = fixture(true);
  write("stage.ts", "in the index");
  git("add", ".");
  write("stage.ts", "in the worktree");
  const first = execute(root, "diffpack", "--staged", "--format", "json");
  const second = execute(root, "diffpack", "--diff", "staged", "--format=json");
  expect(first.status).toBe(0);
  expect(first.stdout).toBe(second.stdout);
  expect(JSON.parse(first.stdout).files[0].hunks[0]).toContain("+in the index");
  expect(first.stdout).not.toContain("in the worktree");
});

test.each([
  ["--budget", "-1"],
  ["--budget", "NaN"],
  ["--budget", "1.5"],
  ["--budget", "0"],
  ["--format", "yaml"],
  ["--diff", "main", "--staged"],
  ["--diff=--output=MARKER"],
  ["--staged", "--unstaged"],
  ["--out"],
  ["foo", "bar"],
  ["missing"],
])("rejects invalid arguments %s %s with no stdout", (...args) => {
  const { root, file } = fixture();
  const result = execute(root, "diffpack", ...args);
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("diffpack --help");
  expect(existsSync(file("MARKER"))).toBe(false);
});
