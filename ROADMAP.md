# diffpack roadmap

**Goal.** A developer should be able to package a change for review, understand what was included and spot important omissions before sharing. This schedule assumes one hour per session. Dates and version numbers are targets.

## Week 1 milestones

| Day | Work                                                                             | Exit check                                                                                                                            |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 3   | Implemented shared sensitive-path filtering.                                     | Synthetic private files are absent from Markdown, JSON, tree, summary and patch metadata in every mode.                               |
| 4   | Implemented masking in source and Git review text.                               | Synthetic added, deleted and unchanged context markers are handled without printing their values. Explain false positives and limits. |
| 5   | Define include and exclude filters. Decide how to protect existing output files. | Filters cannot silently re-enable blocked paths. A mistaken destination does not destroy existing work.                               |
| 6   | Make budget behavior clearer. Separate model counts from byte estimates.         | Boundary tests cover Unicode, numeric input, JSON escaping and unlisted paths. Large omitted changes stay visible.                    |
| 7   | Add continuous integration on Windows and Linux.                                 | A clean checkout builds and runs all applicable tests. Skipped cases have a recorded reason.                                          |

## Day 5 in one hour

- **0–10 min.** Run `npm run prepublishOnly` and `node scripts/audit.mjs`. Reproduce both output issues with temporary files. Keep the three privacy checks clear.
- **10–20 min.** Specify repeatable include and exclude patterns, path separators and precedence. A user filter must never restore an ignored file, bypass a protected path or disable redaction.
- **20–35 min.** Test the filters in directory and Git modes, including rename endpoints, nested paths and both formats. Keep excluded paths out of the tree and summary.
- **35–50 min.** Protect existing outputs by default. Decide how to request intentional replacement, preserve symlink protections and prevent recognizable old reports from entering later packs. Test failures without damaging the previous file.
- **50–60 min.** Rebuild, run the complete suite and update the diagnostic, help and README. Review the diff and prepare a pull request. Carry unfinished checks into the next session before merging.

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
