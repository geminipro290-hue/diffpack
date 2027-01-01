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

### Next task

Day 7 adds automated checks on Windows and Linux. Confirm the Windows-specific skips and exercise the CLI from a fresh checkout on each platform.

### Repeatable checks

Run from the repository root after installing dependencies. The first command builds the executable and checks the project without publishing. The second runs temporary, synthetic examples. Add `--bench` to the second command for the optional scaling test.

```cmd
npm run prepublishOnly
node scripts\audit.mjs
```
