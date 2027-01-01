#!/usr/bin/env node
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import pkg from "../package.json" with { type: "json" };
import { checkOutput, saveReport } from "./core/output.js";
import { type PackOptions, packWithStats } from "./core/packer.js";
import { redactText } from "./core/redaction.js";
import { parseLimit } from "./core/tokenizer.js";

const help = `diffpack — Codebase context and Git diffs for AI coding agents

Usage: diffpack [directory] [options]

Common sensitive paths are omitted and recognized secrets are masked with [REDACTED].
Review the output before sharing. Detection is incomplete.
Read the current directory by default. Write the result to stdout unless --out is set.

Options:
  --diff <mode|ref>  staged, unstaged, or a Git revision to compare with the working tree
  --staged           Alias for --diff staged
  --unstaged         Alias for --diff unstaged
  --include <glob>   Include matches under the target (repeatable, any match)
  --exclude <glob>   Drop matches even if included (repeatable)
  --budget <tokens>  Estimate at 3 UTF-8 bytes per token (default 12000)
  --max-bytes <n>    Exact UTF-8 byte cap instead of --budget
  --stats            Show byte usage, estimate and omissions on stderr
  --format <format>  markdown (default) or json
  --out <file>       Write to a file relative to the current working directory
  --force            Replace an existing diffpack report only with --out
  -h, --help         Show this help
  -v, --version      Print the package version

Examples:
  diffpack . --include "src/**/*.ts" --exclude "**/*.test.ts" --stats
  diffpack src --budget 6000
  diffpack --diff staged --format json
  diffpack . --diff main --out ../changes.md`;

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
      "max-bytes": { type: "string" },
      include: { type: "string", multiple: true },
      exclude: { type: "string", multiple: true },
      force: { type: "boolean" },
      stats: { type: "boolean" },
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
  if (values.force && !values.out) throw new Error("--force requires --out.");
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
  if (values.include) options.includes = values.include;
  if (values.exclude) options.excludes = values.exclude;
  if (values.budget !== undefined) options.budget = parseLimit(values.budget, "--budget");
  if (values["max-bytes"] !== undefined)
    options.maxBytes = parseLimit(values["max-bytes"], "--max-bytes");
  if (values.format !== undefined) options.format = values.format;
  if (modes[0] !== undefined) options.diff = modes[0];

  let destination: string | undefined;
  if (values.out) {
    const output = resolve(values.out);
    checkOutput(output);
    const canonical = join(realpathSync(dirname(output)), basename(output));
    checkOutput(canonical);
    options.exclude = relative(root, canonical).split(sep).join("/");
    destination = canonical;
  }
  const { output, stats } = packWithStats(root, options);
  if (destination) saveReport(destination, output, values.force);
  else process.stdout.write(output);
  if (values.stats) {
    const large = stats.largestSkippedPatch;
    const note = large
      ? ` | largest skipped patch ${JSON.stringify(redactText(large.path))} (${large.hunkBytes} hunk bytes)`
      : "";
    console.error(
      `diffpack | UTF-8 bytes ${stats.bytes}/${stats.limit} | estimated tokens ${stats.estimatedTokens} (3 bytes/token, model count unknown) | included ${stats.included} | skipped ${stats.skipped} | unlisted ${stats.unlisted}${note}`,
    );
  }
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`diffpack: ${redactText(message)}\nRun diffpack --help for usage.`);
  process.exitCode = 1;
}
