#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import pkg from "../package.json" with { type: "json" };
import { type PackOptions, pack } from "./core/packer.js";
import { isSensitivePath } from "./core/privacy.js";
import { redactText } from "./core/redaction.js";

const help = `diffpack — Codebase context and Git diffs for AI coding agents

Usage: diffpack [directory] [options]

Common sensitive paths are omitted and recognized secrets are masked with [REDACTED].
Review the output before sharing. Detection is incomplete.
Read the current directory by default. Write the result to stdout unless --out is set.

Options:
  --diff <mode|ref>  staged, unstaged, or a Git revision to compare with the working tree
  --staged           Alias for --diff staged
  --unstaged         Alias for --diff unstaged
  --budget <tokens>  Maximum estimated tokens including formatting (default 12000)
  --format <format>  markdown (default) or json
  --out <file>       Write to a file relative to the current working directory
  -h, --help         Show this help
  -v, --version      Print the package version

Examples:
  diffpack src --budget 6000
  diffpack --diff staged --format json
  diffpack . --diff main --out changes.md`;

// Write only after packing succeeds. A failed write leaves a previous report intact.
function save(path: string, text: string) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error("Refusing to replace a symbolic link with --out.");
  }
  const temp = join(dirname(path), `.diffpack-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, text, { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

function checkOutput(path: string) {
  if (isSensitivePath(path)) throw new Error("Refusing to write --out to a protected path.");
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      diff: { type: "string" },
      staged: { type: "boolean" },
      unstaged: { type: "boolean" },
      budget: { type: "string" },
      format: { type: "string" },
      out: { type: "string" },
    },
  });
  if (values.help) return console.log(help);
  if (values.version) return console.log(pkg.version);

  if (positionals.length > 1) throw new Error("Expected at most one target directory.");
  if (values.format !== undefined && values.format !== "json" && values.format !== "markdown") {
    throw new Error("--format must be markdown or json.");
  }
  if (values.budget !== undefined && !/^[1-9]\d*$/.test(values.budget)) {
    throw new Error("--budget must be a positive integer.");
  }
  const modes = [
    values.diff,
    values.staged ? "staged" : undefined,
    values.unstaged ? "unstaged" : undefined,
  ].filter((mode) => mode !== undefined);
  if (modes.length > 1) throw new Error("Select only one diff mode.");
  if (values.out === "") throw new Error("--out requires a file path.");

  const root = realpathSync(resolve(positionals[0] ?? "."));
  if (!lstatSync(root).isDirectory()) throw new Error("The target must be a directory.");
  const options: PackOptions = {};
  if (values.budget !== undefined) options.budget = Number(values.budget);
  if (values.format !== undefined) options.format = values.format;
  if (modes[0] !== undefined) options.diff = modes[0];

  if (values.out) {
    const output = resolve(values.out);
    checkOutput(output);
    const canonical = join(realpathSync(dirname(output)), basename(output));
    checkOutput(canonical);
    options.exclude = relative(root, canonical).split(sep).join("/");
    save(canonical, pack(root, options));
  } else {
    process.stdout.write(pack(root, options));
  }
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`diffpack: ${redactText(message)}\nRun diffpack --help for usage.`);
  process.exitCode = 1;
}
