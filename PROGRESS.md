# Project progress

## Day 1 · Initial implementation

PR #1 merged the CLI and packing engine into main. The baseline version string is 0.1.0. The CLI can produce local directory packs and Git comparisons. The MCP server is a placeholder. A version string alone does not indicate a published package.

## Day 2 · Technical audit

- [Architecture, risk review and measurements](docs/day-2-audit.md)
- [Alternative tools and proposed experiment](docs/alternatives.md)
- [Next sessions and completion checks](ROADMAP.md)
- [Local diagnostic and optional benchmark](scripts/audit.mjs)

The Linux baseline passed all 61 tests. The earlier Windows run passed 58 and skipped three symlink cases. The audit adds no runtime behavior or dependencies. It reproduced private-path exposure, removed-line exposure, report re-ingestion and output replacement in synthetic fixtures. The estimated budget remained within its byte limit even when the reference tokenizer counted substantially more tokens.

### Next task

Start with the shared sensitive-path policy on a separate feature branch after this audit is merged. Keep review output local while privacy work is in progress. The next review should include before-and-after diagnostic results and a test for an ignored rename in both directions.

### Repeatable checks

Run from the repository root after installing dependencies. The first command builds the executable and checks the project without publishing. The second runs temporary, synthetic examples. Add `--bench` to the second command for the optional scaling test.

```cmd
npm run prepublishOnly
node scripts\audit.mjs
```
