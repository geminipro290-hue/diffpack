// CI checks use disposable examples. Timing runs are optional.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "diffpack-audit-"));
const env = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: join(base, "empty.gitconfig"),
};
for (const k of Object.keys(env))
  if (k.startsWith("GIT_") && !["GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL"].includes(k))
    delete env[k];

function write(dir, path, text) {
  const dest = join(dir, path);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, text);
  return dest;
}
function run(root, ...args) {
  return execFileSync(process.execPath, [cli, root, ...args], { cwd: base, encoding: "utf8", env });
}
function report(label, observed) {
  console.log(observed ? "[REVIEW]" : "[CLEAR]", label);
}
function runGit(root, ...args) {
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "core.autocrlf=false",
      ...args,
    ],
    { cwd: root, env, stdio: "pipe" },
  );
}

function checks() {
  const root = join(base, "example");
  mkdirSync(root);
  const git = (...args) => runGit(root, ...args);
  git("init", "-q");
  write(root, ".gitignore", "ignored.txt\n");
  write(root, "ignored.txt", "IGNORED_MARKER");
  write(root, ".env", "DEMO=ENV_MARKER\n");
  const credential = (label) => `const password = "SYNTHETIC_${label}";\n`;
  const context = 'const apiKey = "SYNTHETIC_CONTEXT";\n';
  write(root, "src/normal.ts", `${context}${credential("OLD")}// OLD_MARKER\n`);
  git("add", ".gitignore", "src/normal.ts");
  git("commit", "-qm", "synthetic test");
  write(root, "src/normal.ts", `${context}${credential("NEW")}// NEW_MARKER\n`);
  const result = run(root, "--format", "json");
  assert(!result.includes("IGNORED_MARKER"));
  assert(result.includes("NEW_MARKER"));
  const envVisible = (text) => text.includes("ENV_MARKER") || text.includes(".env");
  report("Unignored .env contents included", envVisible(result));
  const diff = run(root, "--diff", "unstaged");
  assert(diff.includes("+// NEW_MARKER"));
  assert(diff.includes("-// OLD_MARKER"), "Ordinary removed lines should remain visible.");
  const exposed = (text) => text.includes("SYNTHETIC_");
  report("Synthetic credential visible in source or diff", exposed(result) || exposed(diff));
  assert(!exposed(result) && !exposed(diff), "A synthetic credential reached the output.");
  const content = JSON.parse(result).files.find((entry) => entry.path === "src/normal.ts")?.content;
  assert(content?.includes('const password = "[REDACTED]";'), "Source value was not masked.");
  for (const line of [
    ' const apiKey = "[REDACTED]";',
    '-const password = "[REDACTED]";',
    '+const password = "[REDACTED]";',
  ])
    assert(diff.includes(line), "Missing masked context, removal or addition.");
  console.log("[PASS] Source, added, removed and context values masked. Ordinary edits retained.");
  git("add", "-f", ".env", "src/normal.ts");
  const staged = run(root, "--staged");
  report("Staged .env contents included", envVisible(staged));
  assert(!exposed(staged) && staged.includes("[REDACTED]"), "Staged screening failed.");
  assert(
    !envVisible(result) && !envVisible(staged),
    "Sensitive path appeared in an audit fixture.",
  );
  console.log("[PASS] Environment file names and contents excluded from both packs.");
  write(root, ".gitignore", "ignored.txt\n.env\n");
  assert(!run(root).includes("ENV_MARKER"));
  assert(!run(root, "--staged").includes("ENV_MARKER"));
  const dest = write(root, "disposable.md", "PREVIOUS_MARKER");
  for (const flags of [[], ["--force"]]) {
    const refused = spawnSync(process.execPath, [cli, root, "--out", dest, ...flags], {
      cwd: base,
      encoding: "utf8",
      env,
    });
    assert.equal(refused.status, 1);
    assert.equal(refused.stdout, "");
    assert(refused.stderr.includes("--force"));
  }
  const replaced = readFileSync(dest, "utf8") !== "PREVIOUS_MARKER";
  report("An unrelated existing output was replaced", replaced);
  assert(!replaced);
  for (const format of ["markdown", "json"]) {
    const output = join(root, `report.${format}`);
    const args = ["--out", output, "--format", format];
    run(root, ...args);
    run(root, ...args, "--force");
    assert(!readFileSync(output, "utf8").includes(`report.${format}`));
    renameSync(output, join(root, `archived-${format}.txt`));
  }
  const repeated = run(root, "--format", "json", "--include", "**").includes("archived-");
  report("A renamed report re-entered the next pack", repeated);
  assert(!repeated);
  const only = run(
    root,
    "--include",
    "src/**/*.ts",
    "--include",
    "*.md",
    "--exclude",
    "disposable.md",
    "--max-bytes",
    "900",
    "--format",
    "json",
  );
  assert.deepEqual(
    JSON.parse(only).files.map((f) => f.path),
    ["src/normal.ts"],
  );
  assert(only.includes("[REDACTED]") && !exposed(only));
  assert(Buffer.byteLength(only) <= 900);
  console.log("[PASS] Filters, explicit replacement and renamed report checks.");
  const limited = join(base, "limited");
  write(limited, "src/core/oversize.ts", "x".repeat(70000));
  write(limited, "src/short.ts", "export const count = 1;");
  for (const format of ["json", "markdown"]) {
    const out = run(limited, "--budget", "150", "--format", format);
    assert(Buffer.byteLength(out) <= 450);
    assert(out.includes("short.ts") && out.includes("oversize.ts") && !out.includes("xxxx"));
    if (format === "json")
      assert.deepEqual(JSON.parse(out).summary.skipped, ["src/core/oversize.ts"]);
  }
  console.log("[PASS] Ignore controls, diff selection, output self-exclusion and budget checks.");
  console.log("Checked synthetic examples only. No repository contents were packed.");
}

// Exclude fixture setup and the warmup from the measurement. Each sample runs
// the real CLI in a fresh process and checks the complete output envelope.
function measure(root, count, mode) {
  const args = ["--budget", "12000", "--format", "json"];
  if (mode !== "files") args.push("--diff", mode);
  const samples = [];
  let bytes;
  let included;
  for (let i = 0; i < 6; i++) {
    const start = performance.now();
    const result = run(root, ...args);
    if (i > 0) samples.push(performance.now() - start);
    bytes = Buffer.byteLength(result);
    assert(bytes <= 36000);
    const report = JSON.parse(result);
    const { files, summary } = report;
    included = summary.included;
    assert.equal(included + summary.skippedCount, count);
    assert.equal(files.length, included);
    assert(included > 0);
    assert.equal(summary.skipped.length + summary.unlisted, summary.skippedCount);
    if (mode !== "files") {
      assert.equal(report.diff, mode);
      assert(!result.includes("IGNORE_MARKER"));
      for (const change of files) {
        assert.match(change.path, /^src\/d\d+\/f\d+\.ts$/);
        assert(change.hunks.join("").includes("+export const value = 2;"));
        assert(change.hunks.join("").includes("-export const value = 1;"));
      }
    }
  }
  const median = samples.sort((a, b) => a - b)[2].toFixed(1);
  console.log(`${count} ${mode} | median ms ${median} | bytes ${bytes} | included ${included}`);
}

function benchmark() {
  const root = join(base, "bench");
  for (const n of [100, 1000, 5000, 5001]) {
    if (n === 5001) write(root, "large.txt", Buffer.alloc(32 * 1024 * 1024, 88));
    else
      for (let i = 0; i < n; i++) {
        const file = write(
          root,
          `src/d${String(i % 20).padStart(2, "0")}/f${String(i).padStart(5, "0")}.ts`,
          "export const x = 1;\n".repeat(50),
        );
        utimesSync(file, 1700000000, 1700000000);
      }
    measure(root, n, "files");
  }
}

function benchmarkGit() {
  for (const n of [100, 1000]) {
    const root = join(base, `git-${n}`);
    mkdirSync(root);
    const git = (...args) => runGit(root, ...args);
    git("init", "-q");
    git("symbolic-ref", "HEAD", "refs/heads/main");
    git("config", "core.autocrlf", "false");
    write(root, ".gitignore", "ignored.ts\n");
    function populate(value) {
      // Distinct blobs exercise the batching used to filter old reports.
      for (let i = 0; i < n; i++) {
        const path = `src/d${i % 20}/f${String(i).padStart(5, "0")}.ts`;
        const file = write(root, path, `// item ${i}\nexport const value = ${value};\n`);
        utimesSync(file, 1700000000 + value, 1700000000 + value);
      }
      write(root, "ignored.ts", `// IGNORE_MARKER ${value}\n`);
    }
    populate(1);
    git("add", "-f", ".gitignore", "src", "ignored.ts");
    git("commit", "-qm", "baseline");
    populate(2);
    measure(root, n, "unstaged");
    git("add", "-u");
    measure(root, n, "staged");
    git("switch", "-q", "-c", "changes");
    git("commit", "-qm", "edits");
    measure(root, n, "main");
  }
}

try {
  checks();
  if (process.argv.includes("--bench")) benchmark();
  if (process.argv.includes("--bench-git")) benchmarkGit();
} finally {
  rmSync(base, { recursive: true, force: true });
}
