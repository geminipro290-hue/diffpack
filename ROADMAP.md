# diffpack roadmap

**Goal.** A developer should be able to package a change for review, understand what was included and spot important omissions before sharing. This schedule assumes one hour per session. Dates and version numbers are targets.

## Week 1 milestones

| Day | Work                                                                             | Exit check                                                                                                                            |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 3   | Implemented shared sensitive-path filtering.                                     | Synthetic private files are absent from Markdown, JSON, tree, summary and patch metadata in every mode.                               |
| 4   | Check ordinary source and both sides of patches for sensitive text.              | Synthetic added, deleted and unchanged context markers are handled without printing their values. Explain false positives and limits. |
| 5   | Define include and exclude filters. Decide how to protect existing output files. | Filters cannot silently re-enable blocked paths. A mistaken destination does not destroy existing work.                               |
| 6   | Make budget behavior clearer. Separate model counts from byte estimates.         | Boundary tests cover Unicode, numeric input, JSON escaping and unlisted paths. Large omitted changes stay visible.                    |
| 7   | Add continuous integration on Windows and Linux.                                 | A clean checkout builds and runs all applicable tests. Skipped cases have a recorded reason.                                          |

## Day 4 in one hour

- **0–10 min.** Rebuild and run the [local diagnostic](scripts/audit.mjs). Confirm both environment checks are clear. Inspect the remaining removed-line example.
- **10–20 min.** Define a content policy for ordinary files. Use unmistakably fake values in tests. Include a safe placeholder and a false positive control.
- **20–40 min.** Apply a common content check to ordinary text and added, removed and unchanged lines of a diff. Avoid leaking matches through diagnostics. Decide when to omit an entire patch instead of changing its meaning.
- **40–50 min.** Check Markdown and JSON under tight budgets. Confirm byte counts reflect the final output. Ensure Day 3 path exclusions still win.
- **50–60 min.** Run `npm run prepublishOnly` and `node scripts/audit.mjs`. Update the limitations and prepare a focused pull request. If work remains, finish the checks before merging.

The removed-line diagnostic currently uses an ordinary marker. Replace it with a specific synthetic credential fixture for the next check. Normal deleted source lines should still be visible.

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
