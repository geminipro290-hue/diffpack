import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { pack, packWithStats } from "../src/core/packer.js";
import { parseLimit, resolveLimit } from "../src/core/tokenizer.js";
import { fixture } from "./fixture.js";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const formats = ["json", "markdown"] as const;
function run(cwd: string, ...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
}

test("only positive decimal integers fit either CLI limit", () => {
  for (const flag of ["--budget", "--max-bytes"] as const) {
    for (const input of [
      "",
      "-1",
      "+1",
      "1.25",
      "1e5",
      "NaN",
      "0",
      "03",
      " 42",
      "42 ",
      "9007199254740992",
      "0xFF",
      "Infinity",
      "12_000",
    ]) {
      expect(() => parseLimit(input, flag)).toThrow(flag);
    }
    expect(parseLimit("123", flag)).toBe(123);
  }
});

test("byte and token limits have distinct, safe numeric boundaries", () => {
  const max = Number.MAX_SAFE_INTEGER;
  expect(resolveLimit({})).toBe(36000);
  expect(resolveLimit({ maxBytes: max })).toBe(max);
  expect(resolveLimit({ budget: Math.floor(max / 3) })).toBe(max - 1);
  expect(() => resolveLimit({ budget: Math.floor(max / 3) + 1 })).toThrow("--budget");
  for (const maxBytes of [0, Infinity, NaN, max + 1, 1.25, -1])
    expect(() => resolveLimit({ maxBytes })).toThrow("--max-bytes");
  expect(() => resolveLimit({ budget: 200, maxBytes: 600 })).toThrow("--max-bytes");
});

for (const format of formats) {
  test(`${format} measures the final escaped, masked UTF-8 output to the last byte`, () => {
    const { root, write } = fixture();
    write("src/नमस्ते 🚀.ts", 'const password = "x";\r\n// 你好 café 😀\t"\\\\````"\r\n');
    const full = pack(root, { format });
    const bytes = Buffer.byteLength(full);
    expect(full).toContain("[REDACTED]");
    expect(bytes).toBeGreaterThan(full.length);
    const exact = packWithStats(root, { format, maxBytes: bytes });
    expect(exact.output).toBe(full);
    expect(exact.stats).toEqual({
      bytes,
      limit: bytes,
      estimatedTokens: Math.ceil(bytes / 3),
      included: 1,
      skipped: 0,
      unlisted: 0,
    });
    const smaller = packWithStats(root, { format, maxBytes: bytes - 1 });
    expect(smaller.stats.skipped).toBe(1);
    expect(smaller.stats.bytes).toBeLessThan(bytes);
    expect(smaller.output).not.toContain("你好");
  });

  test(`${format} reports an actionable minimum for tiny limits`, () => {
    const { root } = fixture();
    const minimum = Buffer.byteLength(pack(root, { format }));
    expect(() => pack(root, { format, maxBytes: minimum - 1 })).toThrow(`at least ${minimum}`);
    expect(packWithStats(root, { format, maxBytes: minimum }).stats.bytes).toBe(minimum);
  });

  test(`${format} handles numeric input, line endings and hundreds of omitted names`, () => {
    const { root, write } = fixture();
    const digits = "1,2,3,4,5,6,7,8,9,0,\n".repeat(500);
    write("numbers.txt", digits);
    const single = packWithStats(root, { format, budget: 4000 });
    expect(single.stats.estimatedTokens).toBe(Math.ceil(Buffer.byteLength(single.output) / 3));
    expect(single.stats.included).toBe(1);
    for (let i = 0; i < 137; i++) write(`src/दिन-${i}.ts`, "x".repeat(2000));
    for (const maxBytes of [200, 229, 300, 501, 999, 1201]) {
      const { output, stats } = packWithStats(root, { format, maxBytes });
      expect(Buffer.byteLength(output)).toBeLessThanOrEqual(maxBytes);
      expect(stats.unlisted).toBeGreaterThan(0);
      expect(stats.included + stats.skipped).toBe(138);
      if (format === "json") {
        const { summary } = JSON.parse(output);
        expect(summary.unlisted + summary.skipped.length).toBe(summary.skippedCount);
        expect(summary.unlisted).toBe(stats.unlisted);
      } else expect(output).toContain(`${stats.unlisted} skipped paths not listed.`);
    }
  });

  test(`${format} gives the largest omitted diff first chance at scarce summary space`, () => {
    const { root, git, write } = fixture(true);
    for (let i = 0; i < 18; i++) write(`src/early-${i}.ts`, "a".repeat(1700));
    write("z.txt", "b".repeat(8000));
    git("add", "-A");
    const { output, stats } = packWithStats(root, { format, diff: "staged", maxBytes: 260 });
    expect(stats.unlisted).toBeGreaterThan(0);
    expect(stats.skipped).toBe(19);
    expect(stats.bytes).toBeLessThanOrEqual(260);
    expect(output).toContain("z.txt");
    expect(output).not.toContain("bbbb");
    if (format === "json") expect(JSON.parse(output).summary.skipped[0]).toBe("z.txt");
  }, 20000);
}

test("stats are opt-in on stderr and do not alter JSON on stdout or disk", () => {
  const { root, write, file } = fixture();
  write("a.ts", 'const token = "SYNTHETIC"; // 🚀\n');
  const args = ["--format", "json", "--max-bytes", "501"];
  const plain = run(root, ...args);
  const stats = run(root, ...args, "--stats");
  const out = run(root, ...args, "--stats", "--out", "output.json");
  expect(plain.status).toBe(0);
  expect(plain.stderr).toBe("");
  expect(stats.status).toBe(0);
  expect(out.status).toBe(0);
  expect(out.stdout).toBe("");
  expect(stats.stdout).toBe(plain.stdout);
  expect(JSON.parse(plain.stdout).files[0].content).toContain("[REDACTED]");
  const disk = readFileSync(file("output.json"));
  expect(disk.toString()).toBe(plain.stdout);
  expect(out.stderr).toBe(stats.stderr);
  expect(stats.stderr).toContain(`UTF-8 bytes ${disk.length}/501`);
  expect(stats.stderr).toContain(`estimated tokens ${Math.ceil(disk.length / 3)}`);
  expect(stats.stderr).toContain("model count unknown");
  expect(stats.stderr).not.toContain("SYNTHETIC");
}, 20000);

test("invalid combinations and tiny caps leave existing output and stdout untouched", () => {
  const { root, file, write } = fixture();
  const original = pack(root);
  write("result.md", original);
  for (const flags of [
    ["--max-bytes", "99", "--budget", "100"],
    ["--max-bytes", "1"],
    ["--max-bytes", "1e6"],
    ["--exclude", "!allow"],
  ]) {
    const r = run(root, "--stats", "--out", "result.md", "--force", ...flags);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).not.toContain("UTF-8 bytes");
    expect(readFileSync(file("result.md"), "utf8")).toBe(original);
  }
}, 30000);

test("stats identify a large skipped patch even when its path cannot fit the report", () => {
  const { root, write, git } = fixture(true);
  const name = `feature-${"z".repeat(90)}.ts`;
  write(name, "x".repeat(5000));
  git("add", "-A");
  const result = run(root, "--staged", "--format", "json", "--stats", "--max-bytes", "180");
  expect(result.status).toBe(0);
  expect(result.stderr).toContain("largest skipped patch");
  expect(result.stderr).toContain(name);
  expect(result.stderr).not.toContain("xxxx");
  expect(JSON.parse(result.stdout).summary.unlisted).toBe(1);
  expect(result.stdout).not.toContain(name);
}, 20000);
