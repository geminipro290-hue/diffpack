# diffpack

Pack a directory or a Git diff into a single Markdown or JSON document for a coding agent. The CLI ranks files, builds a tree, and fits the result into an estimated token budget. It works locally and needs no project configuration.

## Quick start

Use Node.js 24 or Node.js 20.19.x or later in the 20.x line for development. The compiled CLI targets Node.js 20.0.0 and later. Install Git for repository scans, diff mode and the test suite.

From the extracted project directory, run the following commands.

```sh
npm ci
npm run build
node dist/cli.js --help
node dist/cli.js src --budget 6000
node dist/cli.js . --format json --out ../context.json
```

Use `node dist/cli.js` from the source checkout. To try the installed command names locally, run `npm link` after building. The examples below use the installed name.

```sh
diffpack
diffpack ./src --budget 12000 --out ../context.md
diffpack . --diff staged --format json
diffpack . --diff unstaged
diffpack . --diff main --budget 6000 --out ../changes.md
```

**Review each pack locally before sharing.** Diffpack skips [common sensitive paths](#sensitive-paths) and [masks recognized values](#content-redaction) in eligible text. These checks can miss secrets. Choose a new output file outside the input directory to avoid re-packing old reports.

## CLI reference

`diffpack [directory] [options]` reads the current directory when the path is omitted.

| Option                            | Behavior                                                                                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--budget N`                      | Maximum estimated tokens in the entire document. Defaults to 12000.                                                                                             |
| `--format markdown`               | Default output with a tree, fenced source or unified patches, and a summary.                                                                                    |
| `--format json`                   | One compact JSON object with the same content and summary.                                                                                                      |
| `--out PATH`                      | Replaces a file relative to the current working directory. The parent directory must exist.                                                                     |
| `--diff staged` or `--staged`     | Compares the index with HEAD, including staged additions before the initial commit.                                                                             |
| `--diff unstaged` or `--unstaged` | Compares the working tree with the index.                                                                                                                       |
| `--diff REF`                      | Compares a verified branch, tag or commit with the working tree, as in `git diff main`. Includes committed, staged and unstaged differences from that revision. |
| `-h`, `--help`                    | Shows usage.                                                                                                                                                    |
| `-v`, `--version`                 | Prints the package version.                                                                                                                                     |

Without `--out`, only the document goes to stdout. With `--out`, diffpack excludes that path from the pack, writes to a temporary file in the destination directory and renames it into place. It refuses symlink destinations and protected paths. Other existing files can be replaced. Errors go to stderr with exit code 1.

## What gets packed

Directory mode includes eligible tracked and untracked files. Git repositories use batched `git check-ignore --no-index` calls at each directory depth. These honor nested `.gitignore` files, `.git/info/exclude`, negations, parent rules and applicable Git excludes even for already tracked paths. Standalone folders use the typed `ignore` package, the only runtime dependency.

The scanner prunes `.git`, `node_modules`, `dist` and `build` directories. It skips `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, common image and binary extensions, symlinks and special files. It checks UTF-8 input in 64 KiB blocks and rejects invalid sequences, NULs and binary controls. UTF-16 and other non-UTF-8 encodings can therefore be skipped.

Diff mode includes only changes Git reports for the selected directory. Untracked files enter a diff once staged. The same path exclusions apply to both sides of a rename. Changes retain their Git status and patch header. Recognized values are masked and some patch bodies are withheld. Pure renames can have zero hunks. Binary changes, submodule changes and transitions between files and symlinks are excluded.

The CLI passes arguments directly to Git with shell execution disabled, resolves revisions to object IDs, and disables external diff and text conversion drivers. Use repositories whose local Git configuration you trust. If Git output exceeds 128 MiB, select a smaller target directory.

## Sensitive paths

One case-insensitive rule set applies to directory packs, staged changes, unstaged changes and revision comparisons. Markdown and JSON use the same filtered input. Git ignore negations cannot re-enable protected paths.

| Category                      | Examples excluded by default                                                                                                                    |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment files             | `.env`, `.env.production.local`, `.envrc`, `backend.env` and `.env.example`                                                                     |
| Private directories           | `.ssh/`, `.aws/`, `.azure/`, `.kube/`, `.docker/`, `gcloud/`, `.gnupg/`, `secrets/`                                                             |
| Keys, certificates and stores | `id_ed25519`, `id_rsa.bak`, `*.key`, `*.pem`, `*.p12`, `*.pfx`, `*.crt`, `*.jks`                                                                |
| Provider credentials          | `serviceAccountKey.json`, `application_default_credentials.json`, `client_secret_*.json`, Firebase Admin SDK exports with a recognized filename |
| Login and database settings   | `.npmrc`, `.netrc`, `.pgpass`, `.my.cnf`, `database.yml`, `db.config.js`, `credentials.json`, `secrets.yaml`                                    |
| Infrastructure state          | `*.tfvars`, `*.tfvars.json`, `*.tfstate` and common backup variants                                                                             |

The rules deliberately omit some harmless files, including environment templates and public certificates. A template name cannot guarantee placeholder values. Examples of eligible names outside protected folders include `env.ts`, `src/credentials.ts`, `database.schema.json` and `id_rsa.pub`.

- The scanner skips protected directories before descending and rejects matching files before opening them. Selecting a folder under a protected directory yields an empty pack.
- Git can still read and buffer local patch bytes. The parser drops matching records before decoding their hunks. If Git detects a rename, either protected endpoint excludes the pair. For subfolder comparisons the CLI also checks repository-wide rename metadata, while the patch stays scoped to the selected folder.
- Excluded paths have no file entry, tree row or budget omission. The summary counts only eligible files that did not fit. No override flag is provided.

**Limits.** This is a filename policy. A differently named copy, a rename Git reports as unrelated additions and deletions, or a reference inside an eligible file can still reveal information. Directory scans use current names only. Keep project-specific exclusions in Git ignore rules. The policy does not stop you from committing files to Git.

## Content redaction

Diffpack replaces recognized credentials with `[REDACTED]` by default. It works locally on the copy used for a report. It leaves the source file, staging area and history unchanged. Both formats and both output routes use the same rules. There is no switch to reveal matches.

For example, a diff that changes a literal password and a retry limit might appear like this.

```diff
-const password = "[REDACTED]";
+const password = "[REDACTED]";
-const retries = 2;
+const retries = 3;
```

The two placeholders do not tell you whether the original values were equal. Use the original Git diff locally if you need that information. **Treat the report as a review copy. Do not apply it as a patch.**

| Input                                                                                             | What the report shows                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Common assignments such as `password`, `apiKey`, `client_secret`, `accessToken` and `DB_PASSWORD` | A marker replaces the recognized value. Simple quotes and surrounding code usually remain.                                                                              |
| Basic or Bearer authorization headers, selected provider token prefixes and JWT-like text         | Recognized credentials become markers. The tool does not check whether a credential works.                                                                              |
| A URL such as `postgres://demo:fake@localhost/db`                                                 | `postgres://[REDACTED]@localhost/db`. Hosts and database names remain visible.                                                                                          |
| A direct reference such as `process.env.DB_PASSWORD` or a simple `${CLIENT_SECRET}` placeholder   | The reference usually remains visible. Literal fallbacks can cause the body to be withheld.                                                                             |
| A recognized private-key boundary, block secret or ambiguous multiline assignment                 | A short notice replaces the file body. In diff mode one such hunk withholds all hunks for that file, with a notice appended to the header. Other files remain eligible. |

The filter checks added, removed and unchanged Git lines, including source text Git repeats in `@@` headings. Detected values are replaced before formatting and budget accounting. Diffpack checks CLI error messages too. It never sends matches to a verification service.

**Limits and false positives.** These are patterns, not a parser for every language. Harmless examples, public API keys and variables ending in `token` can be masked. Unknown formats, unlabelled or encoded values, complex escaping, split strings and fragments outside visible diff context can escape detection. For example, a partial key with neither boundary in view may be missed. Filenames, revision names and Git metadata can still be visible. Keep secrets out of those names. Use ignore rules for project-specific private files and inspect the full output locally.

For a local check after building, run `node scripts/audit.mjs`. It uses temporary folders and fake data. Expect three CLEAR results and a PASS for source and Git redaction. The remaining two REVIEW lines cover output replacement and reusing older reports.

## Ranking, estimates and truncation

The estimator computes `ceil(UTF-8 bytes / 3)` on the final serialized document, including the tree, filenames, fences, JSON escaping, summary and trailing newline. For example, a budget of 12000 allows 36000 UTF-8 bytes. The calculation needs no model vocabulary or network call.

**Accuracy depends on the model and input.** A model can count fewer tokens for English comments and more for dense punctuation, numbers, encoded data or some languages. There is no guaranteed percentage error. Leave headroom or verify the final text with the target model's tokenizer if a hard model limit matters.

Source extensions receive 30 points and paths under `src`, `core`, `lib`, `app`, `internal` or `packages` receive 25. Tests, fixtures and examples lose 15. Recency contributes up to 50 points using `50 / (1 + age in days)` relative to the newest candidate. Ties use modification time and then path. Missing files, including deleted paths, get a modification time of zero.

The packer considers whole review entries in score order. It measures their serialized size after masking. To limit speculative reads, a source file larger than both 64 KiB and the full byte budget is skipped even if masking might shrink it enough to fit. The initial binary check still reads the input stream. If one is too large, it tries the next. The tree shows included paths only. The summary counts budget omissions separately from scanner exclusions. The packer reserves space for skipped names and lists additional names when space permits. If a list cannot fit, the summary gives the exact number of unlisted paths. If even the document structure and counts cannot fit, the CLI reports a minimum budget and preserves existing output.

## JSON structure

A file pack has the following shape. The CLI serializes it without indentation.

```json
{
  "mode": "files",
  "tree": ".\n  src/\n    app.ts",
  "files": [{ "path": "src/app.ts", "content": "export const ready = true;\n" }],
  "summary": {
    "included": 1,
    "skippedCount": 1,
    "skipped": ["notes.md"],
    "unlisted": 0
  }
}
```

A diff pack sets `mode` to `"diff"` and adds `diff` with the requested comparison. Each entry has `path`, `status`, `header`, `hunks` and an optional `oldPath` for a rename. Concatenate `header + hunks.join("")` for its review text. A withheld patch has a notice in `header` and an empty `hunks` array. A withheld body still counts as an included entry when its notice fits. In both modes, `summary.skippedCount` equals `summary.skipped.length + summary.unlisted`.

## Development and verification

```sh
npm ci
npm run build
npm run lint
npm run typecheck
npm test
npm pack --dry-run
```

`npm test` builds the CLI through `pretest` and runs Vitest. `npm run prepublishOnly` combines lint, type checking and tests without publishing. Use `npm run dev` to watch and rebuild, or `npm run format` to apply Biome formatting. The `prepack` build produces the two executables before npm collects files.

## Project files

| File                      | Purpose                                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------- |
| `src/cli.ts`              | Parses arguments, validates input and routes output to stdout or a file.                     |
| `src/core/redaction.ts`   | Masks recognized values in source and Git hunks and withholds ambiguous bodies.              |
| `src/core/privacy.ts`     | Defines shared case-insensitive rules for sensitive paths.                                   |
| `src/core/scanner.ts`     | Walks directories, applies ignore rules and screens text files.                              |
| `src/core/tokenizer.ts`   | Converts UTF-8 byte counts to token estimates and budgets to bytes.                          |
| `src/core/git.ts`         | Runs Git with explicit argument arrays and batches ignore checks.                            |
| `src/core/gitDiff.ts`     | Resolves revisions and parses raw paths, statuses, rename pairs and unified hunks.           |
| `src/core/packer.ts`      | Ranks candidates, calculates serialized sizes and produces Markdown or JSON.                 |
| `src/mcp.ts`              | Reserved MCP entry point. It reports its placeholder status on stderr and exits with code 1. |
| `tests/fixture.ts`        | Creates and cleans up temporary folders and local Git repositories.                          |
| `tests/redaction.test.ts` | Covers masking, safe lookalikes, Git headings, error messages and final byte limits.         |
| `tests/privacy.test.ts`   | Tests protected paths, rename boundaries, public files and CLI output safeguards.            |
| `tests/scanner.test.ts`   | Tests the scanner with and without a repository.                                             |
| `tests/tokenizer.test.ts` | Checks UTF-8 counting, rounding and budget validation.                                       |
| `tests/gitDiff.test.ts`   | Checks Git modes, unusual filenames, filters, hunks and invalid revisions.                   |
| `tests/packer.test.ts`    | Checks ranking, exact serialized budgets and summaries.                                      |
| `tests/cli.test.ts`       | Runs the built executables, checks arguments and exercises stdout and file output.           |
| `package.json`            | Defines scripts, executable names, engine requirements and dependencies.                     |
| `package-lock.json`       | Locks the npm dependency tree for reproducible installs.                                     |
| `tsconfig.json`           | Enables strict NodeNext checks with Node types.                                              |
| `tsdown.config.ts`        | Emits the ESM executables `dist/cli.js` and `dist/mcp.js`.                                   |
| `biome.json`              | Defines lint and formatting rules.                                                           |
| `.gitignore`              | Excludes generated files, dependencies, coverage and logs.                                   |
| `README.md`               | Documents usage, limitations and implementation.                                             |
| `LICENSE`                 | MIT license.                                                                                 |
