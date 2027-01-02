# diffpack roadmap

**Goal.** A developer should be able to package a change for review, understand what was included and spot important omissions before sharing. This schedule assumes one hour per session. Dates and version numbers are targets.

## Week 1 milestones

| Day | Work                                                                  | Exit check                                                                                                                            |
| --- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 3   | Implemented shared sensitive-path filtering.                          | Synthetic private files are absent from Markdown, JSON, tree, summary and patch metadata in every mode.                               |
| 4   | Implemented masking in source and Git review text.                    | Synthetic added, deleted and unchanged context markers are handled without printing their values. Explain false positives and limits. |
| 5   | Implemented filters, protected writes and recognition of old reports. | Filters cannot silently re-enable blocked paths. A mistaken destination does not destroy existing work.                               |
| 6   | Implemented exact byte caps and separate estimated-token diagnostics. | Boundary tests cover Unicode, numeric input, JSON escaping and unlisted paths. Large omitted changes stay visible.                    |
| 7   | Added Windows and Linux CI for two Node versions.                     | A clean checkout builds and runs all applicable tests. Skipped cases have a recorded reason.                                          |

## Week 2 start

Day 8 checks that directory packs use the bytes the scanner examined. Symlink tests now run wherever permissions allow. The [first separate Git and directory timings](PROGRESS.md#local-measurements) give a baseline for the next change.

### Day 9 in one hour

- **0–10 min.** Review the four CI results and check any link-test skips in the logs.
- **10–25 min.** Repeat `node scripts/audit.mjs --bench-git`. Count the Git commands used for each comparison.
- **25–45 min.** Measure how much time goes into identifying previous reports. Compare an unchanged run with one small optimization.
- **45–60 min.** Check ignored files, reports renamed in Git, staged changes and the output cap. Keep a change only if the improvement is repeatable and these checks still pass.

## Weeks 2–8

| Sessions | Milestone               | Evidence before moving on                                                                                                                               |
| -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8–14     | Reliability and scaling | Measure large directories and Git diffs separately. Preserve ignore behavior and protect against changing files. Add Windows capability tests.          |
| 15–21    | Local MCP tools         | Demonstrate repo_map, pack_context and pack_git_diff against one approved workspace. Reject invalid inputs and keep stdout protocol-only.               |
| 22–28    | Contributor experience  | Clean install on a second machine, explain how to report bugs privately and test a first contribution from the documentation.                           |
| 29–35    | Candidate v0.1.0        | Run the [review experiment](docs/alternatives.md), test the npm tarball in a separate folder and inspect exactly what ships. Publish only after review. |
| 36–42    | Candidate v0.2.0        | Try TypeScript and JavaScript signature extraction. Measure how often reviewers still need the full function body.                                      |
| 43–49    | Candidate v0.3.0        | Compare import-aware selection with the current scorer. Add a review preset if the results justify it.                                                  |
| 50–56    | Real user feedback      | Publish a reproducible demo, record installation problems, fix the most common issue and update priorities.                                             |

Potential later experiments include C/C++, Python and Verilog testbench context. Remote MCP hosting, a stable public API and broad language support depend on demand and maintenance capacity.
