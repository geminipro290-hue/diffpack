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

### Next task

Day 4 addresses sensitive values in otherwise eligible text, including removed lines. Review packs before sharing. The [README](README.md#sensitive-paths) explains the boundaries. General file replacement and old-report re-ingestion remain on the Day 5 plan.

### Repeatable checks

Run from the repository root after installing dependencies. The first command builds the executable and checks the project without publishing. The second runs temporary, synthetic examples. Add `--bench` to the second command for the optional scaling test.

```cmd
npm run prepublishOnly
node scripts\audit.mjs
```
