# Project progress

## Day 1 · Initial implementation

PR #1 merged the CLI and packing engine into main. The baseline version string is 0.1.0. The CLI can produce local directory packs and Git comparisons. The MCP server is a placeholder. A version string alone does not indicate a published package.

## Day 2 · Technical audit

- [Architecture, risk review and measurements](docs/day-2-audit.md)
- [Alternative tools and proposed experiment](docs/alternatives.md)
- [Next sessions and completion checks](ROADMAP.md)
- [Local diagnostic and optional benchmark](scripts/audit.mjs)

The Linux baseline passed all 61 tests. The earlier Windows run passed 58 and skipped three symlink cases. The audit adds no runtime behavior or dependencies. It reproduced private-path exposure, removed-line exposure, report re-ingestion and output replacement in synthetic fixtures. The estimated budget remained within its byte limit even when the reference tokenizer counted substantially more tokens.

PR #2 merged the audit and LF line-ending policy. The Windows baseline on Node.js 26.15.1 measured median times of 621.4, 643.9, 788.1 and 821.7 ms for 100, 1,000, 5,000 and 5,001 files respectively. The last case added a 32 MiB text file. These are local reference measurements.

## Day 3 · Sensitive path filtering

The [shared policy](src/core/privacy.ts) filters paths before directory file reads and before creating Git change entries. It also rejects protected output destinations. No dependencies or output fields changed.

| Synthetic diagnostic                            | Day 2  | Day 3  |
| ----------------------------------------------- | ------ | ------ |
| Unignored environment file included             | REVIEW | CLEAR  |
| Staged environment file included                | REVIEW | CLEAR  |
| Removed line visible in ordinary source         | REVIEW | REVIEW |
| Unrelated existing output replaced              | REVIEW | REVIEW |
| Previous report included under a different name | REVIEW | REVIEW |

The new [regression suite](tests/privacy.test.ts) covers standalone and Git folders, ignore negations, Windows separators, mixed case, templates, safe lookalikes, skipped-path accounting, deletions, renames across directory boundaries and CLI writes. The first 11 cases failed on the Day 2 baseline. The expanded suite adds 14 cases to the original 61.

The Windows run passed 72 tests and skipped three symlink cases. All 14 new privacy tests passed.

## Day 4 · Content redaction

The [redaction rules](src/core/redaction.ts) mask recognized values in file bodies, Git hunk headings, added and deleted lines, unchanged context and CLI diagnostics. An ambiguous private-key block or multiline assignment can withhold a whole body. See [examples and limitations](README.md#content-redaction). The JSON fields, CLI options and dependencies are unchanged.

The [new tests](tests/redaction.test.ts) add 20 cases to the existing 75. Coverage includes a credential Git repeats in a section heading, separate hunks, an unchanged environment lookup, literal fallbacks, escaped quotes, exact budgets, output files and a failed command.

The audit now distinguishes an ordinary deletion from a leaked value. A deleted comment must still appear. The old, new and unchanged synthetic credentials must be masked. Both Day 3 environment checks must also stay clear.

## Days 5 and 6 · File selection, report protection and budgets

- Repeat `--include` and `--exclude` in file and Git modes. Exclusions take priority over includes, and the privacy rules still apply.
- `--out` refuses an existing file. `--force` permits an explicit refresh of a recognized report. File scans and Git comparisons skip recognizable old reports under other names.
- `--max-bytes` gives a direct UTF-8 ceiling. `--stats` separates actual output size from the three-byte token estimate and identifies the largest skipped patch. A model can count the same text differently.
- Added 36 tests across three suites. The previous 95 cases remain, with the CLI replacement test updated for the deliberate behavior change. No package dependencies or JSON fields changed.

The synthetic audit now clears both Day 4 output findings. The other three checks must stay clear. The test set covers staged edits when the working copy differs, a report moved within a subdirectory, small budgets and explicit refresh failures. Check [usage and limitations](README.md#creating-and-updating-reports) before sharing output.

## Days 7 and 8 · CI and files that change during a scan

- Added four GitHub Actions jobs covering Linux and Windows with Node 20.19.x and 24.x. Each job installs from the lockfile, checks the code, builds, runs Vitest and the audit, verifies a 4 KiB filtered pack and inspects the npm package.
- Replaced platform-wide skips with tests that try the required symlink operation and report a reason when it is unavailable. Git's staged type change runs independently of that permission.
- Added a check that the source bytes selected for a directory pack match the bytes screened during scanning. The CLI regression test edits the file during its second read and checks that the original report survives.
- Added `--bench-git` to the audit. The directory and Git measurements use separate fixtures and share the same output limit.

### Local measurements

One Linux run used Node 24.24.0 and Git 2.56.1. Each figure is a median in milliseconds from five measured CLI processes after one warmup. All ten cases stayed under 36,000 bytes and accounted for every eligible file. Each Git fixture also contained one ignored tracked file that had to stay out of the report.

| Eligible files | Directory | Unstaged | Staged | Branch |
| -------------: | --------: | -------: | -----: | -----: |
|            100 |     220.2 |    182.9 |  175.6 |  215.3 |
|          1,000 |     293.3 |    451.6 |  650.0 |  678.5 |
|          5,000 |     830.0 |        — |      — |      — |
|          5,001 |     878.2 |        — |      — |      — |

The last directory row adds one 32 MiB text file. Directory fixtures contain 50-line files. Git fixtures change one line per file in a temporary repository. The modes exercise different inputs, so use each column as a baseline for that workload.

### Repeatable checks

```cmd
npm ci
npm run prepublishOnly
node scripts\audit.mjs
npm run check:package
```

For the optional timings, run `node scripts\audit.mjs --bench --bench-git`. See [the development notes](README.md#development-and-verification) for the reasons a link test can skip. This checkout has 142 tests across 11 suites, including four that need real symlinks.

### Next task

Use the Git timings to investigate the cost of checking old reports in large diffs. Keep the synthetic ignored file and the tests for renamed reports in the comparison.
