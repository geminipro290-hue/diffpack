# diffpack roadmap

**Goal.** A developer should be able to package a change for review, understand what was included and spot important omissions before sharing. This schedule assumes one hour per session. Dates and version numbers are targets.

## The next five sessions

| Day | Work                                                                             | Exit check                                                                                                                            |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 3   | Share one sensitive-path policy between the directory scanner and Git parser.    | Synthetic private files are absent from Markdown, JSON, tree, summary and patch metadata in every mode.                               |
| 4   | Check ordinary source and both sides of patches for sensitive text.              | Synthetic added, deleted and unchanged context markers are handled without printing their values. Explain false positives and limits. |
| 5   | Define include and exclude filters. Decide how to protect existing output files. | Filters cannot silently re-enable blocked paths. A mistaken destination does not destroy existing work.                               |
| 6   | Make budget behavior clearer. Separate model counts from byte estimates.         | Boundary tests cover Unicode, numeric input, JSON escaping and unlisted paths. Large omitted changes stay visible.                    |
| 7   | Add continuous integration on Windows and Linux.                                 | A clean checkout builds and runs all applicable tests. Skipped cases have a recorded reason.                                          |

## Day 3 in one hour

- **0–10 min.** Rebuild and run the [audit diagnostic](scripts/audit.mjs). Explain why adding a path to Git ignore rules changes the result.
- **10–20 min.** Write failing tests using fake values. Cover nested `.env` variants, private key files, cloud credentials and safe lookalikes. Decide explicitly how to handle templates such as `.env.example`.
- **20–40 min.** Implement a shared path predicate. Apply it before file content is read and before creating change entries. Check both rename paths and do not list rejected names. Treat templates as potentially sensitive until content screening exists.
- **40–50 min.** Verify directory, staged, unstaged and branch modes in both output formats. Confirm ordinary source remains visible. Check a deleted path as well as a moved one.
- **50–60 min.** Run `npm run prepublishOnly` and `node scripts/audit.mjs`. Review the change, document remaining risks and open a focused pull request. If time runs out, finish the checks before merging.

The removed-line marker in a normal source file should still appear after a path-only change. That is the Day 4 problem. Avoid claiming that a filename filter guarantees privacy.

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
