// Local diagnostic, not a CI gate. All data is synthetic and disposable.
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
function checks() {
  const root = join(base, "example");
  mkdirSync(root);
  function git(...args) {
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
    const samples = [];
    let result;
    for (let i = 0; i < 6; i++) {
      const start = performance.now();
      result = run(root, "--budget", "12000", "--format", "json");
      if (i > 0) samples.push(performance.now() - start);
      assert(Buffer.byteLength(result) <= 36000);
    }
    const summary = JSON.parse(result).summary;
    assert.equal(summary.included + summary.skippedCount, n);
    console.log(
      n,
      "files | median ms",
      samples.sort((a, b) => a - b)[2].toFixed(1),
      "| bytes",
      Buffer.byteLength(result),
      "| included",
      summary.included,
    );
  }
}
try {
  checks();
  if (process.argv.includes("--bench")) benchmark();
} finally {
  rmSync(base, { recursive: true, force: true });
}
