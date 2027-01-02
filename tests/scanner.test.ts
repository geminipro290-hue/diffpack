import { expect, test } from "vitest";
import { scanDirectory } from "../src/core/scanner.js";
import { fixture, testLink } from "./fixture.js";

const paths = (root: string) => scanDirectory(root).map((entry) => entry.path);

for (const repo of [true, false]) {
  test(`nested rules, negations and directory pruning (${repo ? "Git" : "standalone"})`, () => {
    const { root, write } = fixture(repo);
    write(
      ".gitignore",
      "*.log\n/root-only.txt\ncache/\n!cache/a.ts\n**/generated/**\n!public.log\n",
    );
    write("src/.gitignore", "!keep.log\n/private.ts\n");
    for (const name of [
      "root-only.txt",
      "src/root-only.txt",
      "src/keep.log",
      "src/no.log",
      "cache/a.ts",
      "public.log",
      "src/private.ts",
      "src/lib/private.ts",
      "src/generated/x.ts",
      "src/lib/app.ts",
      "generated/example.md",
      "src/deep/cache/x.ts",
    ])
      write(name);
    expect(paths(root)).toEqual([
      ".gitignore",
      "public.log",
      "src/.gitignore",
      "src/keep.log",
      "src/lib/app.ts",
      "src/lib/private.ts",
      "src/root-only.txt",
    ]);
  });

  test(`local excludes have lower priority than .gitignore (${repo ? "Git" : "standalone"})`, () => {
    const { root, write } = fixture(repo);
    write(".git/info/exclude", "*.local\n/secrets/\n");
    write(".gitignore", "!show.local\n");
    write("notes.local");
    write("show.local");
    write("secrets/private.txt");
    expect(paths(root)).toEqual([".gitignore", "show.local"]);
  });
}

test("a subdirectory target still respects ancestor Git rules and tracked ignores", () => {
  const { write, file, commit } = fixture(true);
  write("src/sub/hidden.ts");
  write("src/sub/good.ts");
  write("src/sub/personal.ts");
  commit();
  write(".gitignore", "/src/sub/hidden.ts\n");
  write(".git/info/exclude", "/src/sub/personal.ts\n");
  expect(paths(file("src/sub"))).toEqual(["good.ts"]);
});

test("skips default directories at every depth, lockfiles and text images", () => {
  const { root, write } = fixture();
  for (const dir of ["node_modules", "dist", "build", ".git"]) {
    write(`${dir}/x.ts`);
    write(`src/${dir}/x.ts`);
  }
  for (const name of [
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "logo.SVG",
    "pic.JpG",
    "photo.webp",
    "archive.zip",
    "icon.woff2",
    "audio.mp3",
    "compiled.bin",
  ]) {
    write(`src/${name}`);
  }
  write("src/builder.ts");
  write("src/distribute/index.js");
  expect(paths(root)).toEqual(["src/builder.ts", "src/distribute/index.js"]);
});

test("detects binary controls, invalid UTF-8, late NULs and incomplete multibyte tails", () => {
  const { root, write } = fixture();
  write("empty", "");
  write("unicode.ts", `${"x".repeat(65535)}🚀 नमस्ते`);
  write("null.ts", "a\0b");
  write("binary", Buffer.from([1, 2, 3, 4]));
  write("bad.ts", Buffer.from([0xff, 0xfe, 0x50]));
  write("bad-tail", Buffer.from([0x41, 0xc2]));
  write("late.ts", `${"x".repeat(130000)}\0`);
  write("normal", "line\r\n\tend");
  expect(paths(root)).toEqual(["empty", "normal", "unicode.ts"]);
});

test("does not follow a directory symlink cycle", (context) => {
  const { root, file, write } = fixture();
  write("normal.ts");
  testLink(context, root, file("loop"), "dir");
  expect(paths(root)).toEqual(["normal.ts"]);
});

test("does not follow an external file symlink", (context) => {
  const { root, file, write } = fixture();
  const outside = fixture();
  outside.write("private.txt");
  write("normal.ts");
  testLink(context, outside.file("private.txt"), file("external.ts"));
  expect(paths(root)).toEqual(["normal.ts"]);
});

test("an explicit output file is excluded without ignoring similarly named files", () => {
  const { root, write } = fixture(true);
  write("pack.md");
  write("sub/pack.md");
  expect(scanDirectory(root, "pack.md").map((f) => f.path)).toEqual(["sub/pack.md"]);
});
