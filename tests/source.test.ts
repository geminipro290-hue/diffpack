import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, unlinkSync, utimesSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { pack } from "../src/core/packer.js";
import { scanDirectory } from "../src/core/scanner.js";
import { readSource } from "../src/core/source.js";
import { fixture, testLink } from "./fixture.js";

const changed = /source file changed during packing/i;

function scanned(text = "one\n") {
  const tree = fixture();
  tree.write("entry.ts", text);
  const path = tree.file("entry.ts");
  utimesSync(path, 1700000000, 1700000000);
  const [source] = scanDirectory(tree.root);
  if (!source) throw new Error("Expected a text file");
  return { ...tree, path, source, read: () => readSource(path, source) };
}

test("unchanged bytes survive both reads, including an empty file and split UTF-8", () => {
  for (const input of ["", "first\r\nsecond\n", `${"x".repeat(65535)}🚀 नमस्ते`]) {
    const { read } = scanned(input);
    expect(read()).toBe(input);
  }
});

test("a same-length edit with the original mtime cannot reuse the scan", () => {
  const { path, source, read, write, root } = scanned();
  write("entry.ts", "two\n");
  utimesSync(path, 1700000000, 1700000000);
  expect(read).toThrow(changed);
  // Simulate a filesystem whose timestamps did not change at all.
  const [latest] = scanDirectory(root);
  if (!latest) throw new Error("Expected the new text file");
  expect(() => readSource(path, { ...latest, digest: source.digest })).toThrow(changed);
});

test("a replacement with identical contents is detected by file identity", () => {
  const { file, path, read, write } = scanned();
  write("replacement", "one\n");
  utimesSync(file("replacement"), 1700000000, 1700000000);
  renameSync(file("replacement"), path);
  expect(read).toThrow(changed);
});

test.each(["", "much longer text", "a\0b\n"])("rejects a changed source (%#)", (text) => {
  const { read, write } = scanned();
  write("entry.ts", text);
  expect(read).toThrow(changed);
});

test("deletion or replacement with a directory fails cleanly", () => {
  const { path, read } = scanned();
  unlinkSync(path);
  expect(read).toThrow(changed);
  mkdirSync(path);
  expect(read).toThrow(changed);
});

test("a link swapped in after scanning cannot supply the selected contents", (context) => {
  const { path, read } = scanned();
  const outside = fixture();
  outside.write("private", "replacement");
  unlinkSync(path);
  testLink(context, outside.file("private"), path);
  expect(read).toThrow(changed);
});

test("scan metadata stays out of the public report", () => {
  const { root, source } = scanned('const password = "SYNTHETIC_SECRET";\n');
  const output = pack(root, { format: "json" });
  expect(JSON.parse(output).files).toEqual([
    { path: "entry.ts", content: 'const password = "[REDACTED]";\n' },
  ]);
  expect(output).not.toContain(source.digest);
  expect(output).not.toContain(source.identity);
});

test("a write during the second read leaves stdout and a previous report untouched", () => {
  const { path, root } = scanned();
  const other = fixture();
  const previous = pack(root);
  other.write("previous.md", previous);
  // Interpose only in this child so a write lands at the exact read boundary.
  // No sleeps, background writers or production-only test hooks.
  other.write(
    "edit.cjs",
    `
    const fs = require("node:fs");
    const open = fs.openSync;
    const read = fs.readSync;
    let opens = 0;
    let selected;
    fs.openSync = function (path, ...args) {
      const fd = open(path, ...args);
      if (require("node:path").basename(String(path)) === "entry.ts" && ++opens === 2) selected = fd;
      return fd;
    };
    fs.readSync = function (fd, ...args) {
      const n = read(fd, ...args);
      if (fd === selected) {
        selected = undefined;
        fs.appendFileSync(process.env.EDIT_FILE, "CHANGED_MARKER");
      }
      return n;
    };
    require("node:module").syncBuiltinESMExports();
  `,
  );
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const result = spawnSync(
    process.execPath,
    ["--require", other.file("edit.cjs"), cli, root, "--out", other.file("previous.md"), "--force"],
    { encoding: "utf8", env: { ...process.env, EDIT_FILE: path } },
  );
  expect(readFileSync(path, "utf8")).toContain("CHANGED_MARKER");
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toMatch(changed);
  expect(result.stderr).not.toContain("CHANGED_MARKER");
  expect(readFileSync(other.file("previous.md"), "utf8")).toBe(previous);
});
