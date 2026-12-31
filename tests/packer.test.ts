import { utimesSync } from "node:fs";
import { expect, test } from "vitest";
import { pack } from "../src/core/packer.js";
import { estimateTokens } from "../src/core/tokenizer.js";
import { fixture } from "./fixture.js";

test("the default Markdown tree has one row per directory, with safe fences", () => {
  const { root, write } = fixture();
  write("src/b.ts", "export const b = 2;\n");
  write("src/a.ts", "export const a = 1;\n");
  write("docs/example.md", "```ts\nconst demo = 1;\n```\n");
  const md = pack(root);
  expect(md).toContain(".\n  docs/\n    example.md\n  src/\n    a.ts\n    b.ts");
  expect(md).toContain("````md\n```ts\nconst demo = 1;\n```\n````");
  expect(md).toContain("Included: 3 | Skipped: 0");
  expect(pack(root)).toBe(md);
});

test("ranks code and most recently modified files before older code and docs", () => {
  const { root, write, file } = fixture();
  const old = new Date("2023-01-01");
  const recent = new Date("2025-01-01");
  for (const name of ["docs/README.md", "src/core/old.ts", "src/core/new.ts"]) {
    write(name, "x".repeat(260));
    const mtime = name.includes("old") ? old : recent;
    utimesSync(file(name), mtime, mtime);
  }
  const all = JSON.parse(pack(root, { format: "json" }));
  expect(all.files.map((entry: { path: string }) => entry.path)).toEqual([
    "src/core/new.ts",
    "src/core/old.ts",
    "docs/README.md",
  ]);
  const report = JSON.parse(pack(root, { format: "json", budget: 200 }));
  expect(report.files).toHaveLength(1);
  expect(report.files[0].path).toBe("src/core/new.ts");
  expect(report.summary).toEqual({
    included: 1,
    skippedCount: 2,
    skipped: ["src/core/old.ts", "docs/README.md"],
    unlisted: 0,
  });
});

test("oversized top-ranked files do not prevent smaller files from fitting", () => {
  const { root, write } = fixture();
  write("src/core/large.ts", "x".repeat(100000));
  write("small.md", "small text");
  const md = pack(root, { budget: 100 });
  expect(estimateTokens(md)).toBeLessThanOrEqual(100);
  expect(md).toContain("small text");
  expect(md).toContain("Truncation summary");
  expect(md).toContain("Skipped: 1");
  expect(md).toContain("- `src/core/large.ts`");
  expect(md).not.toContain("xxxxx");
});

test("JSON round-trips escaped text, unicode and empty files at an exact budget", () => {
  const { root, write } = fixture();
  const code = 'const a = "🚀";\r\n\t// \\ \n'.repeat(25);
  write("src/नमस्ते.ts", code);
  write("empty", "");
  const all = pack(root, { format: "json" });
  const budget = estimateTokens(all);
  expect(pack(root, { format: "json", budget })).toBe(all);
  expect(JSON.parse(all).files).toEqual([
    { path: "src/नमस्ते.ts", content: code },
    { path: "empty", content: "" },
  ]);
  const less = pack(root, { format: "json", budget: budget - 1 });
  expect(estimateTokens(less)).toBeLessThan(budget);
  expect(JSON.parse(less).summary.skippedCount).toBeGreaterThan(0);
});

test("the skip list is bounded when hundreds of filenames cannot fit", () => {
  const { root, write } = fixture();
  for (let i = 0; i < 120; i++) write(`src/core/module-number-${i}.ts`, "x".repeat(800));
  const text = pack(root, { format: "json", budget: 110 });
  const { summary } = JSON.parse(text);
  expect(estimateTokens(text)).toBeLessThanOrEqual(110);
  expect(summary.skipped.length).toBeGreaterThan(0);
  expect(summary.unlisted).toBeGreaterThan(0);
  expect(summary.skipped.length + summary.unlisted).toBe(120);
  const markdown = pack(root, { budget: 110 });
  expect(markdown).toContain("skipped paths not listed");
  expect(estimateTokens(markdown)).toBeLessThanOrEqual(110);
});

test("escaped filenames and varying budgets never break the serialized cap", () => {
  const { root, write } = fixture();
  for (let i = 0; i < 8; i++) {
    write(`src/dir${i % 2}/x${i}🚀.ts`, '\n\t"x"\\'.repeat(i * 9));
  }
  for (const format of ["markdown", "json"] as const) {
    for (let budget = 60; budget <= 800; budget += 13) {
      const text = pack(root, { format, budget });
      expect(estimateTokens(text)).toBeLessThanOrEqual(budget);
      if (format === "json") {
        const { summary, files } = JSON.parse(text);
        expect(files.length + summary.skippedCount).toBe(8);
        expect(summary.unlisted + summary.skipped.length).toBe(summary.skippedCount);
      }
    }
  }
});

test("empty directories return valid reports, tiny budgets fail with a minimum", () => {
  const { root } = fixture();
  const text = pack(root, { format: "json" });
  expect(JSON.parse(text)).toMatchObject({
    tree: ".",
    files: [],
    summary: { included: 0, skippedCount: 0 },
  });
  expect(() => pack(root, { format: "json", budget: 1 })).toThrow(
    `at least ${estimateTokens(text)}`,
  );
  expect(() => pack(root, { budget: 0 })).toThrow("--budget");
});

test("reserves room for names even when many small files compete with the summary", () => {
  const { root, write } = fixture();
  for (let i = 0; i < 40; i++) write(`src/${i}.ts`, "export const x = 1;");
  const text = pack(root, { format: "json", budget: 300 });
  const { files, summary } = JSON.parse(text);
  expect(files.length).toBeGreaterThan(0);
  expect(summary.skipped.length).toBeGreaterThan(2);
  expect(summary.skippedCount + files.length).toBe(40);
  expect(estimateTokens(text)).toBeLessThanOrEqual(300);
});
