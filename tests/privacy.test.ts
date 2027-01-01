import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { readGitDiff } from "../src/core/gitDiff.js";
import { pack } from "../src/core/packer.js";
import { isSensitivePath } from "../src/core/privacy.js";
import { scanDirectory } from "../src/core/scanner.js";
import { fixture } from "./fixture.js";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const marker = "SYNTHETIC_PRIVATE_CONTENT";
const formats = ["markdown", "json"] as const;
const hidden = [
  ".env",
  ".ENV.production.local",
  "app/.env.example",
  "app/.envrc",
  "nested/backend.env",
  ".aws/credentials",
  ".aws/config",
  ".ssh/custom",
  ".kube/config",
  "cache/.Azure/state",
  ".docker/config.json",
  "home/.config/gcloud/token.db",
  "serviceAccountKey.json",
  "prod-service-account.json",
  "app-firebase-adminsdk-test.json",
  "client_secret_example.json",
  "application_default_credentials.json",
  "keys/ID_ED25519",
  "id_rsa.bak",
  "id_ecdsa_sk",
  "nested/server.KEY",
  "cert.pem",
  "signing.pfx",
  "config/release.p12",
  "database.yml",
  "db.config.json",
  "database.config.ts",
  "gcp-key.json",
  ".pg_service.conf",
  ".npmrc",
  "credentials.json",
  ".netrc",
  "prod/secrets.yaml",
  "app/backend.env.local",
  "config/database.production.yml",
  "terraform.tfstate.backup",
];
const visible = [
  ".environment",
  "env.ts",
  "README.md",
  "src/credentials.ts",
  "src/secrets.ts",
  "src/key.ts",
  "src/KeyStore.java",
  "id_rsa.pub",
  "config/database.ts",
  "config/database.schema.json",
  "package.json",
  "docs/key-management.md",
  "src/serviceAccount.ts",
  "public/keyboard.json",
];

test("Windows separators, mixed case and backup suffixes obey the same policy on every OS", () => {
  for (const name of [
    String.raw`C:\Projects\repo\.SsH\other`,
    String.raw`src\Private\test.PEM.BAK`,
    String.raw`src\.eNv.Prod.old`,
    "id_ed25519_sk",
    "a/.envrc.local",
    "app/secret.json~",
    "test/.netrc.save",
    "service_account_key.json",
    "server.p8",
    "signing.jks",
    "cert.pfx",
    "server.crt",
    "app/.kube/config",
    "app/private.key.bak.old",
    "credentials.yml.enc",
  ])
    expect(isSensitivePath(name), name).toBe(true);
  for (const name of [
    String.raw`C:\Projects\repo\src\credentialStore.ts`,
    ".environment",
    "README.md",
    "test.env.ts",
    "environments/dev.ts",
    "db.schema.json",
    "server.key.ts",
    "src/secretary.json",
    "id_rsa.pub",
    "public-key.pub",
  ])
    expect(isSensitivePath(name), name).toBe(false);
});

function absent(report: string, paths: string[]) {
  expect(report).not.toContain(marker);
  for (const path of paths) expect(report).not.toContain(path);
}

for (const useGit of [false, true]) {
  test(`private files stay out of ${useGit ? "Git" : "standalone"} scans even with negations`, () => {
    const { root, write } = fixture(useGit);
    for (const name of hidden) write(name, marker);
    for (const name of visible) write(name, "safe");
    // The rules themselves are eligible text. Compare selected paths rather than
    // searching file content for the patterns written into .gitignore.
    write(".gitignore", "!.env\n!*.pem\n!**/.aws/credentials\n");
    expect(scanDirectory(root).map((f) => f.path)).toEqual([...visible, ".gitignore"].sort());
    for (const format of formats) expect(pack(root, { format })).not.toContain(marker);
  }, 20000);
}

test("private files never enter the tree, ranking, skip list or counts", () => {
  const { root, write } = fixture();
  write("safe.ts", "x".repeat(10000));
  write("nested/unique-pair.key", marker.repeat(400));
  write(".env.local", marker);
  for (const format of formats) {
    const text = pack(root, { format, budget: 120 });
    absent(text, [".env.local", "unique-pair.key", "nested"]);
    expect(text).toContain("safe.ts");
    if (format === "json")
      expect(JSON.parse(text).summary).toEqual({
        included: 0,
        skippedCount: 1,
        skipped: ["safe.ts"],
        unlisted: 0,
      });
  }
});

test("a direct target inside a protected folder yields no files or diff entries", () => {
  const { root, file, git, write } = fixture(true);
  write(".ssh/sub/ordinary.txt", marker);
  git("add", "-f", ".ssh/sub/ordinary.txt");
  expect(scanDirectory(root)).toEqual([]);
  for (const dir of [file(".ssh"), file(".ssh/sub")]) {
    expect(scanDirectory(dir)).toEqual([]);
    expect(readGitDiff(dir, "staged")).toEqual([]);
  }
});

for (const mode of ["staged", "unstaged", "main"] as const) {
  test(`${mode} hides private changes and deletions but preserves the adjacent public hunk`, () => {
    const { root, write, commit, git } = fixture(true);
    write("aaa/.env.production", marker);
    write("normal.ts", "before\n");
    write("zzz/obsolete.pem", marker);
    commit();
    write("aaa/.env.production", `${marker}_CHANGED\n`);
    write("normal.ts", "after\n");
    git("rm", "-q", "zzz/obsolete.pem");
    if (mode === "unstaged") git("restore", "--staged", "zzz/obsolete.pem");
    else git("add", "-A");
    if (mode === "main") {
      git("checkout", "-qb", "work");
      git("commit", "-qm", "change");
    }
    for (const format of formats) {
      const text = pack(root, { diff: mode, format });
      absent(text, [".env.production", "obsolete.pem", "aaa/", "zzz/"]);
      expect(text).toContain("+after");
      if (format === "json") {
        const data = JSON.parse(text);
        expect(data.files.map((e: { path: string }) => e.path)).toEqual(["normal.ts"]);
        expect(data.summary.skippedCount).toBe(0);
      }
    }
  }, 20000);
}

test("both endpoints of detected private and ignored renames disappear, public rename remains", () => {
  const { root, write, git, commit } = fixture(true);
  const pairs = [
    [".env.secret", "unprotected.txt"],
    ["old-public.txt", "confidential.key"],
    ["ignored-old.txt", "otherwise-safe.txt"],
    ["visible-before.txt", "ignored-new.txt"],
    ["public.txt", "new-public.txt"],
  ] as const;
  for (const [from] of pairs) write(from, `original-${from}\n`);
  commit();
  for (const [from, to] of pairs) git("mv", from, to);
  write(".gitignore", "ignored-*.txt\n");
  for (const format of formats) {
    const report = pack(root, { format, diff: "staged" });
    absent(report, pairs.slice(0, 4).flat());
    expect(report).toContain("public.txt");
    expect(report).toContain("new-public.txt");
  }
}, 20000);

test("subdirectory diffs do not turn a sensitive rename into a visible add or delete", () => {
  const { file, write, commit, git } = fixture(true);
  write(".env", `${marker}_ONE\n`);
  write("sub/previous.txt", `${marker}_TWO\n`);
  write("sub/safe.ts", "before\n");
  write("ignored.txt", "ignored\n");
  write("outside.txt", "keep me\n");
  commit();
  git("mv", ".env", "sub/now.txt");
  git("mv", "ignored.txt", "sub/blocked.txt");
  git("mv", "outside.txt", "sub/allowed.txt");
  write(".gitignore", "ignored.txt\n");
  git("mv", "sub/previous.txt", "private.key");
  write("sub/safe.ts", "after\n");
  git("add", "sub/safe.ts");
  for (const diff of ["staged", "main"]) {
    const report = pack(file("sub"), { diff, format: "json" });
    absent(report, ["previous.txt", "now.txt", ".env", "private.key", "blocked.txt"]);
    expect(report).toContain("allowed.txt");
    expect(report).toContain("+after");
  }
}, 20000);

test("a cleanly filtered report is written to disk with no CLI output", () => {
  const { root, file, write, git } = fixture(true);
  write("private-key.pem", marker);
  write("ok.ts", "public change\n");
  git("add", "-A");
  const result = spawnSync(
    process.execPath,
    [cli, "--staged", "--format", "json", "--out", "report.json"],
    { cwd: root, encoding: "utf8" },
  );
  expect(result.status).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
  const report = readFileSync(file("report.json"), "utf8");
  absent(report, ["private-key.pem"]);
  expect(report).toContain("public change");
}, 20000);

test("the CLI refuses a protected output destination without changing its contents", () => {
  const { root, file, write } = fixture();
  write(".env", marker);
  const result = spawnSync(process.execPath, [cli, "--out", ".env"], {
    cwd: root,
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("--out");
  absent(result.stderr, [".env"]);
  expect(readFileSync(file(".env"), "utf8")).toBe(marker);
}, 20000);

test("only sensitive changes produce the same public summary as an empty diff", () => {
  const { root, write, git } = fixture(true);
  write("hidden/account.credentials.json", marker.repeat(100));
  git("add", "-A");
  for (const format of formats) {
    const text = pack(root, { diff: "staged", format, budget: 100 });
    absent(text, ["account.credentials.json", "hidden/", "credentials"]);
    if (format === "json") {
      expect(JSON.parse(text)).toMatchObject({
        tree: ".",
        files: [],
        summary: { included: 0, skippedCount: 0, skipped: [], unlisted: 0 },
      });
    } else expect(text).toContain("Included: 0 | Skipped: 0");
  }
}, 20000);

test("new private files do not change public ranking or the serialized output", () => {
  const { root, write } = fixture();
  write("private/.aws/archive/example.ts", marker);
  write("private/credentials/nested.json", marker);
  write("src/old.ts", "ok");
  const first = pack(root, { format: "json", budget: 160 });
  write("src/.env.example", marker);
  write("src/cert.PEM", marker);
  expect(pack(root, { format: "json", budget: 160 })).toBe(first);
  expect(JSON.parse(first).files).toEqual([{ path: "src/old.ts", content: "ok" }]);
});
