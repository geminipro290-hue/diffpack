import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { pathFilter } from "../src/core/filters.js";
import { pack } from "../src/core/packer.js";
import { fixture } from "./fixture.js";

const formats = ["markdown", "json"] as const;

test("anchored includes are a union, with vetoes on either end of a rename", () => {
  const filter = pathFilter({
    includes: ["src/**/*.ts", "docs/*.md"],
    excludes: ["**/*.test.ts", "src/generated/"],
  });
  expect(filter.accepts("src/index.ts")).toBe(true);
  expect(filter.accepts("src/lib/nested.ts")).toBe(true);
  expect(filter.accepts("docs/intro.md")).toBe(true);
  expect(filter.accepts("docs/other/a.md")).toBe(false);
  expect(filter.accepts("alt/src/x.ts")).toBe(false);
  expect(filter.accepts("src/generated/a.ts")).toBe(false);
  expect(filter.accepts("src/x.ts", "src/old.test.ts")).toBe(false);
  expect(filter.accepts("other/y.txt", "src/old.ts")).toBe(true);
});

test("Windows separators and leading ./ work from the target root", () => {
  const f = pathFilter({ includes: [String.raw`.\src\**\?.ts`] });
  expect(f.accepts("src/nested/x.ts")).toBe(true);
  expect(f.accepts("src/x.ts")).toBe(true);
  expect(f.accepts("src/xx.ts")).toBe(false);
});

test("invalid or unsafe filter syntax produces an error before scanning", () => {
  for (const pattern of [
    "",
    " ",
    "!rescue",
    "/src",
    "c:\\test",
    "../file",
    "a/../b",
    "a//b",
    "#comment",
    "src\nx",
    "./",
  ]) {
    expect(() => pathFilter({ includes: [pattern] })).toThrow("--include");
    expect(() => pathFilter({ excludes: [pattern] })).toThrow("--exclude");
  }
});

for (const repo of [false, true]) {
  test(`directory filters keep privacy, ignore rules and redaction in ${repo ? "Git" : "standalone"} mode`, () => {
    const { root, write } = fixture(repo);
    write(".gitignore", "ignored.ts\n!.env\n");
    write("src/lib/ignored.ts", "DONT_PACK");
    write("src/.env", "DONT_PACK");
    write("src/node_modules/package/file.ts", "DONT_PACK");
    write("src/picture.png", "DONT_PACK");
    write("src/demo.test.ts", "DONT_PACK");
    write("src/generated/demo.ts", "DONT_PACK");
    write("src/f.ts", 'const password="SYNTHETIC_CASE";');
    write("docs/A B.md", "wanted file");
    write("test.ts", "DONT_PACK");
    const opts = {
      includes: ["src/**", "docs/*.md"],
      excludes: ["**/*.test.ts", "src/generated/"],
    };
    for (const format of formats) {
      const report = pack(root, { format, ...opts });
      expect(report).toContain("wanted file");
      expect(report).toContain("[REDACTED]");
      expect(report).not.toMatch(
        /DONT_PACK|SYNTHETIC|ignored\.ts|\.env|generated|demo\.test|node_modules/,
      );
      if (format === "json")
        expect(JSON.parse(report).summary).toEqual({
          included: 2,
          skippedCount: 0,
          skipped: [],
          unlisted: 0,
        });
    }
  }, 20000);
}

test("all entries filtered out leaves a normal empty pack even at a small budget", () => {
  const { root, write } = fixture();
  write("src/large.ts", "x".repeat(50000));
  const result = JSON.parse(pack(root, { includes: ["docs/**"], format: "json", maxBytes: 160 }));
  expect(result.tree).toBe(".");
  expect(result.files).toEqual([]);
  expect(result.summary.skippedCount).toBe(0);
});

for (const diff of ["staged", "unstaged", "main"]) {
  test(`${diff} excludes private and explicitly dropped tracked paths from both formats`, () => {
    const { root, write, git, commit } = fixture(true);
    const names = ["src/core/main.ts", "src/a.test.ts", "src/.env", "src/ignore.ts", "other.ts"];
    for (const n of names) write(n, "before\n");
    commit();
    write(".gitignore", "ignore.ts\n");
    for (const n of names)
      write(n, n === "src/core/main.ts" ? 'const apiKey="SYNTHETIC";\n' : "DONT_PACK\n");
    if (diff !== "unstaged") git("add", "-A");
    if (diff === "main") {
      git("checkout", "-qb", "work");
      commit();
    }
    for (const format of formats) {
      const result = pack(root, { diff, format, includes: ["src/**"], excludes: ["**/*.test.ts"] });
      expect(result).toContain("src/core/main.ts");
      expect(result).toContain("[REDACTED]");
      expect(result).not.toMatch(/SYNTHETIC|DONT_PACK|\.env|ignore\.ts|other\.ts|test\.ts/);
    }
  }, 20000);
}

test("Git checks both rename paths before listing changes or budget omissions", () => {
  const { root, write, git, commit } = fixture(true);
  const pairs = [
    ["old.ts", "new.js"],
    ["blocked.ts", "x.ts"],
    ["from.ts", "blocked.js"],
    ["ok.js", "also.ts"],
  ] as const;
  for (const [a] of pairs) write(a, `name ${a}`);
  commit();
  for (const [a, b] of pairs) git("mv", a, b);
  const result = pack(root, {
    format: "json",
    diff: "staged",
    includes: ["*.ts"],
    excludes: ["blocked.*"],
  });
  expect(result).not.toMatch(/blocked\.|x\.ts|from\.ts/);
  expect(result).toContain("old.ts");
  expect(result).toContain("new.js");
  expect(result).toContain("also.ts");
  expect(JSON.parse(result).summary.included).toBe(2);
}, 20000);

test("the built CLI accepts repeated filters for a subdirectory on Windows or POSIX", () => {
  const { root, write } = fixture();
  write("target/src/a.ts", "kept");
  write("target/docs/b.md", "more");
  write("target/src/x.test.ts", "drop");
  write("target/src/y.ts", "drop");
  const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const run = spawnSync(
    process.execPath,
    [
      cli,
      "target",
      "--format=json",
      "--include",
      String.raw`src\**\*.ts`,
      "--exclude",
      "**/*.test.ts",
      "--include",
      "docs/**",
      "--exclude=src/y.ts",
    ],
    { cwd: root, encoding: "utf8" },
  );
  expect(run.status).toBe(0);
  expect(run.stderr).toBe("");
  expect(JSON.parse(run.stdout).summary.included).toBe(2);
  expect(run.stdout).not.toContain("drop");
}, 20000);
