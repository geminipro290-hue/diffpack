# Day 2 · What diffpack includes and what it misses

**Decision — keep the CLI in development.** Before inviting people to share packs, make sensitive paths private by default in both file and diff mode. The current tool can copy an unignored environment file into either format. Even after excluding those files, a deleted line in a normal source file can still contain a credential.

This is a source review and a local experiment on the v0.1.0 development snapshot associated with PR #1. It adds diagnostics and planning documents only. The baseline came from the saved 21-file source archive, which matched the development workspace byte for byte. The commit reported for the merge was `06511ac`. The remote commit was not independently fetched. Tests used disposable projects and invented markers. No user repository was scanned for credentials.

## Follow one command through the code

Try `node dist/cli.js src --format json --budget 500` after building. The resulting JSON has at most 1,500 UTF-8 bytes. Look at `files` for what was selected and `summary.skipped` for what missed the budget. The tree describes only included files. A file removed by ignore rules is absent from both lists.

| File                    | What it does                                                                                                                  | What to watch                                                                                              |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `src/cli.ts`            | Parses options, resolves paths and sends one result to stdout or a file.                                                      | A temporary file protects against partial writes. A successful rename can still replace an unrelated file. |
| `src/core/scanner.ts`   | Walks directories in layers, asks Git about ignores, uses the ignore library outside a repo and checks text in 64 KiB chunks. | A valid UTF-8 file can still be private. The scanner reads all eligible bytes before ranking.              |
| `src/core/git.ts`       | Runs Git with separate arguments and no shell. Groups ignore queries by directory depth.                                      | The 128 MiB subprocess buffer limit applies before the packer's budget. Git is synchronous.                |
| `src/core/gitDiff.ts`   | Resolves revisions to commit IDs, pairs NUL-separated paths with patches and extracts hunks.                                  | A hunk is one section of a change. Removed lines, context and both sides of renames need privacy checks.   |
| `src/core/tokenizer.ts` | Converts three UTF-8 bytes to one estimated token, rounding up.                                                               | This is a predictable byte budget. Model token counts vary considerably.                                   |
| `src/core/packer.ts`    | Ranks, tries whole files or patches in order, adds new tree rows and checks final serialized length.                          | It reads selected files again. It uses filesystem timestamps rather than Git history.                      |
| `src/mcp.ts`            | Prints a diagnostic to stderr and exits with code 1.                                                                          | There is no running MCP service yet. Do not advertise agent integration as available.                      |

For `--diff staged`, the CLI asks for index changes since HEAD. For `--diff unstaged`, it asks for working tree changes since the index. For `--diff main`, it compares the named commit with the working tree. The branch form includes changes made after branching and local edits. Untracked additions first appear in a diff when staged.

**Ranking example.** A new source file under `src/` receives 30 points for its extension, 25 for its location and 50 for recency. A same-age document outside that directory receives 50. Tests lose 15 points. The clock is the newest candidate, so recency can change after a checkout. A missing file such as a deletion receives timestamp zero. A file too large to fit is skipped whole, and the packer tries smaller candidates. This can omit the most important change in a review.

## Findings and next actions

The observations below separate reproduced behavior from concerns identified by reading the code. A release blocker here is a project recommendation, not a published security rating.

| Priority                                | Evidence              | Risk and proposed acceptance check                                                                                                                                                                                                                                                          |
| --------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 · Before sharing                      | Reproduced            | An unignored `.env` appeared in a JSON file pack and in staged Markdown. Adding it to the working tree's ignore rules removed it from both. Use one default exclusion policy in both paths. Check nested files, both rename paths, tree, summary and patch headers.                         |
| 2 · Before sharing                      | Reproduced            | Removing a fake value from ordinary source still put the old line in the diff. This is correct Git behavior. Add a content check for added, removed and context lines. Verify with synthetic values only.                                                                                   |
| 3 · Before publishing                   | Reproduced            | Pointing `--out` at an unrelated, existing fixture replaced it. The exact output path is excluded during that run, but a later run can include that old report. Protect existing destinations, test a deliberate replacement option and keep generated reports outside the input directory. |
| 4 · Before promising a hard token limit | Measured below        | A 4,000-token estimate admitted a 10,547-token numeric example. Keep the estimate clearly labelled. Offer opt-in model-specific counting if a strict token cap is required.                                                                                                                 |
| 5 · Before large-repo claims            | Measured and reviewed | A 32 MiB file increased work even when the selected files were unchanged. Evaluate rejecting oversized inputs by size before decoding. Keep binary data out of summaries and explain each skip category.                                                                                    |
| 6 · Before MCP                          | Code review           | File checks happen before the selected path is read again. A file can change between reads. Restrict the server to an approved workspace and validate the file actually opened. Keep protocol output separate from diagnostics.                                                             |
| 7 · Improve review quality              | Code review           | Timestamps may deprioritize deletions and unrelated new files can outrank essential dependencies. Compare selected paths against a manually labelled review task. Include a changed-path inventory even when a patch cannot fit.                                                            |

**Today’s workaround.** Review the full output locally before sharing it. Keep sensitive paths ignored and use a new output path outside the repository. Ignore rules alone cannot remove a credential embedded in ordinary code or an old line of a patch. If a real credential was disclosed, follow the provider's rotation and revocation procedure. See [GitHub's remediation guidance](https://docs.github.com/en/code-security/secret-scanning/working-with-secret-scanning-and-push-protection/remediating-a-leaked-secret).

## Measurements

### Token estimate versus one reference encoding

Each row uses one standalone folder containing only `sample.txt`. The compiled CLI packed it as JSON with `--budget 4000`. The count covers the entire serialized result, including the final newline. Reference counts use `js-tiktoken@1.0.21` with `o200k_base`, installed separately for measurement. None of the project dependencies changed.

| Contents of sample.txt  | Output bytes | Estimate | Reference | Estimate error |
| ----------------------- | -----------: | -------: | --------: | -------------: |
| Baseline packer.ts      |        8,443 |    2,815 |     2,506 |         +12.3% |
| Baseline README.md      |       11,027 |    3,676 |     2,199 |         +67.2% |
| Comma-separated digits  |       11,155 |    3,719 |    10,547 |         −64.7% |
| Repeated Hindi greeting |       11,855 |    3,952 |     1,847 |        +114.0% |

The two artificial inputs were `"1,2,3,4,5,6,7,8,9,0,\n".repeat(500)` and `"नमस्ते दुनिया\n".repeat(300)`, using LF line breaks. Error means (estimate − reference) / reference. These four examples illustrate the range of errors, not an average accuracy guarantee. Model-specific message overhead is outside this experiment.

### Directory scaling

Linux, Node.js 24.24.0, Git 2.56.1, JSON, budget 12,000. Each synthetic source file was 1,000 bytes. Inputs were spread across 20 directories with equal modification times. Each scenario launched the built CLI once to warm up and five more times. The table uses the median elapsed time and maximum child process resident memory from the five measured runs. Timing includes Node startup and output capture. Memory was collected separately from the JavaScript diagnostic using Linux wait4.

| Input                           | Median ms | Peak MiB | Included files | Output bytes |
| ------------------------------- | --------: | -------: | -------------: | -----------: |
| 100 files                       |     147.0 |     43.4 |             31 |       35,944 |
| 1,000 files                     |     150.8 |     47.6 |             29 |       35,989 |
| 5,000 files                     |     233.4 |     57.1 |             29 |       35,991 |
| 5,000 plus one 32 MiB text file |     353.3 |     57.6 |             29 |       35,991 |

All results stayed below 36,000 bytes. The extra large file added about 120 ms in this run. The output budget limits the result, not the input read cost. These were standalone folders without Git, on a shared machine. In a second run with the supplied Node diagnostic, the last two medians were 388.4 and 467.6 ms. Treat timing as a local baseline, not a speed claim. Large Git histories, concurrent MCP requests and other operating systems were not benchmarked.

## Verification and Windows coverage

From the project root with dependencies installed, run the following in CMD.

```cmd
npm run prepublishOnly
node scripts\audit.mjs
node scripts\audit.mjs --bench
```

The first command runs lint, type checking, a pretest build and Vitest without publishing. The second creates only temporary fixtures. A REVIEW line identifies something worth checking. CLEAR means the sample did not show that behavior. Assertions stop the diagnostic on a broken control. The optional third command repeats the diagnostic and creates 5,000 files plus a 32 MiB file under the system temporary directory. It reports elapsed time, output size and included file counts. It cleans up on normal completion.

- Linux baseline passed lint, type checking, build and all 61 Vitest cases across five suites. The local npm audit reported zero known dependency vulnerabilities at the time of the check. This says nothing about file privacy.
- The supplied Windows log showed Node.js 26.15.1 with 58 passing and three skipped. The platform checks explicitly bypass the scanner symlink loop and external-link case, the Git file-to-symlink transition and the CLI symlink output guard. No Windows rerun was performed for this report.
- The Windows rename test also uses a simpler filename. Add a Windows runner, attempt a harmless symlink in a temporary fixture, and skip only when the capability is unavailable. Test junctions and case variations separately.
- The benchmark does not measure token accuracy. The tokenizer comparison above is a separate experiment. The normal Vitest suite checks the three-byte rule and formatted output boundaries.

## What to understand before moving on

1. Why can a tracked file be omitted? The ignore check deliberately includes tracked paths via `--no-index`.
2. Why can a deleted credential appear? The patch contains earlier text even though the current file is clean.
3. Why do 29 files fit out of 5,000? The packer spends bytes on content, escaping, tree rows and the skipped-path summary. Larger directories can spend more of the budget describing omissions.
4. Where should the next fix go? A shared path decision used before content selection in both scanning and diff parsing. A filter only in the CLI would leave the future MCP integration inconsistent.

See [the tool comparison](alternatives.md) and [the development plan](../ROADMAP.md).
