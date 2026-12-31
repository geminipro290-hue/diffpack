# Choosing a useful direction for diffpack

The question for a developer reviewing a change is simple. Can I see the important edits, tell what was left out and understand why, without sending an entire project?

This is a comparison of published capabilities with the local diffpack snapshot. It is not a speed comparison. No other tool was installed or scored.

| Tool                                                         | What someone can already do                                                                                                                                                                                                  | Lesson for diffpack                                                                                                                   |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| [Repomix](https://github.com/yamadashy/repomix)              | Pack code, check for sensitive files with Secretlint and compress code with Tree-sitter. Its [CLI reference](https://repomix.com/guide/command-line-options) also lists staged and unstaged diffs and named token encodings. | A Git flag or skeleton mode alone is a weak reason to switch. Make file and patch filtering consistent and show what the budget cost. |
| [Gitingest](https://github.com/coderamp-labs/gitingest)      | Generate a digest from a repository URL or local folder using a web interface, CLI or Python.                                                                                                                                | Keep the first successful local example short. Show sample output and a useful task, not only installation instructions.              |
| [Aider repository map](https://aider.chat/docs/repomap.html) | Use a dependency graph and a token budget to choose useful portions of a map of symbols.                                                                                                                                     | Measure whether import-aware selection finds missing context before adding complexity to the default ranking.                         |
| diffpack today                                               | Pack local files or a selected Git comparison as Markdown or JSON. Rank candidates, include whole patches and count omissions within an estimated budget.                                                                    | Token counts are approximate and default privacy filtering is incomplete. The MCP entry point is still a placeholder.                 |

## Proposed focus for the first release

Aim for a **review pack you can inspect before sharing**. Put the selected comparison, changed paths, estimated size and omission reasons in one portable report. Count privacy exclusions without printing their names. Offer a preview before writing. Keep complete changes when they fit and explicitly identify oversized changes. This is a product direction to test, not a claim of uniqueness.

### A fair experiment

1. Use ten small, public or synthetic changes with permission to process them. Include a deletion, a rename, a large generated file and a change whose test lives elsewhere.
2. Before running any tool, label the changed files and supporting files a reviewer needs. Choose one reference encoding. Compare 2,000, 4,000 and 8,000 reference-token targets.
3. Record the fraction of required paths included, oversize reports, missing change notices, runtime and any synthetic marker exposure. Separate tool defaults from manually tuned settings.
4. Compare the current scorer with changed-file-first selection and one level of imports. Keep a simpler method if quality does not improve. Publish the fixtures, settings and raw numbers before making comparative claims.

For a later hardware example, change a Verilog module port and label its parent module and testbench as required context. Compare those paths with the selected set. Large waveform files should stay out of the pack. Add hardware-specific parsing only if real examples demonstrate a gap.
