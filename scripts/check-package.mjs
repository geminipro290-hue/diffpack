import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Use npm's own entry point so Windows never needs a shell to launch npm.cmd.
const npm = process.env.npm_execpath;
assert(npm, "Run this check with npm run check:package");
const run = (...args) => execFileSync(process.execPath, args, { encoding: "utf8" });
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const bins = { diffpack: "dist/cli.js", "diffpack-mcp": "dist/mcp.js" };
assert.deepEqual(pkg.bin, bins);
for (const file of Object.values(bins)) {
  assert.match(readFileSync(file, "utf8"), /^#!\/usr\/bin\/env node\r?\n/, file);
}
assert.equal(run(bins.diffpack, "--version").trim(), pkg.version);

// Inspect the build just tested. Running prepack here would replace it.
const [preview] = JSON.parse(run(npm, "pack", "--dry-run", "--ignore-scripts", "--json"));
assert.equal(preview.name, "diffpack");
assert.equal(preview.version, pkg.version);
const expected = ["LICENSE", "README.md", "package.json", ...Object.values(bins)].sort();
const paths = preview.files.map(({ path }) => path).sort();
assert.deepEqual(paths, expected);
assert(
  preview.files.every(({ size }) => size > 0),
  "Found an empty file",
);
console.log(`[PASS] ${preview.id} contains ${paths.join(", ")}`);

// In CI this is the output of the preceding shell command, including its quoted glob.
const reportPath = process.argv[2];
if (reportPath) {
  const bytes = readFileSync(reportPath);
  assert(bytes.length <= 4096, "CLI exceeded the byte limit");
  const { mode, files, summary } = JSON.parse(bytes.toString("utf8"));
  assert.equal(mode, "files");
  assert(files.length > 0 && summary.skippedCount > 0, "Expected a truncated tree");
  assert.equal(summary.included, files.length);
  const paths = [...files.map(({ path }) => path), ...summary.skipped];
  for (const path of paths) assert.match(path, /^core\/[^/]+\.ts$/);
  console.log(`[PASS] Filtered report fits in 4096 bytes (${bytes.length} used)`);
}
