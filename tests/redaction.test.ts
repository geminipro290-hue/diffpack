import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { readGitDiff } from "../src/core/gitDiff.js";
import { pack } from "../src/core/packer.js";
import { redactPatch, redactText } from "../src/core/redaction.js";
import { estimateTokens } from "../src/core/tokenizer.js";
import { fixture } from "./fixture.js";

const formats = ["markdown", "json"] as const;
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const mask = "[REDACTED]";

function checkMasked(text: string) {
  expect(text).not.toContain("SYNTHETIC");
  expect(text).toContain(mask);
}

test("masks literals in both formats without modifying the source or including protected paths", () => {
  const { root, write, file } = fixture();
  const src = 'const password = "SYNTHETIC_example";\r\nexport const ready = true;\r\n';
  write("src/config.ts", src);
  write("src/.env.local", "password=SYNTHETIC_excluded");
  for (const format of formats) {
    const report = pack(root, { format });
    checkMasked(report);
    expect(report).not.toContain(".env.local");
    expect(report).toContain("export const ready");
    if (format === "json") {
      expect(JSON.parse(report).files).toEqual([
        { path: "src/config.ts", content: src.replace("SYNTHETIC_example", mask) },
      ]);
    }
  }
  expect(readFileSync(file("src/config.ts"), "utf8")).toBe(src);
});

for (const diff of ["staged", "unstaged", "main"] as const) {
  test(`${diff} masks deleted, added and unchanged context values but keeps diff prefixes and ranges`, () => {
    const { root, write, git, commit } = fixture(true);
    const context = 'const apiKey = "SYNTHETIC_context";\n';
    write("app.ts", `${context}const password = "SYNTHETIC_old";\n// before\n`);
    commit();
    write("app.ts", `${context}const password = "SYNTHETIC_new";\n// after\n`);
    if (diff === "staged") git("add", "app.ts");
    if (diff === "main") {
      git("checkout", "-qb", "feature");
      commit();
    }
    const [change] = readGitDiff(root, diff);
    const hunk = change?.hunks[0] ?? "";
    checkMasked(hunk);
    expect(hunk).toContain('@@ -1,3 +1,3 @@\n const apiKey = "[REDACTED]";');
    expect(hunk).toContain('-const password = "[REDACTED]";');
    expect(hunk).toContain('+const password = "[REDACTED]";');
    for (const format of formats) {
      const report = pack(root, { format, diff });
      checkMasked(report);
      expect(report).toContain("-// before");
      expect(report).toContain("+// after");
      if (format === "json") expect(JSON.parse(report).files[0].hunks).toEqual([hunk]);
    }
  }, 20000);
}

test("a deleted file and a credential in a Git section heading cannot leak", () => {
  const { root, write, git, commit } = fixture(true);
  const prelude = `const password = "SYNTHETIC_heading";\n${"// gap\n".repeat(10)}`;
  write("a.ts", `${prelude}before\n`);
  write("b.txt", "token=SYNTHETIC_deleted");
  commit();
  write("a.ts", `${prelude}after\n`);
  git("rm", "-q", "b.txt");
  git("add", "a.ts");
  const raw = git("diff", "--cached");
  expect(raw).toMatch(/@@.*@@ const password = "SYNTHETIC_heading"/);
  const report = pack(root, { diff: "staged", format: "json" });
  checkMasked(report);
  expect(report).toContain("-token=[REDACTED]");
  expect(report).toContain("No newline at end of file");
  expect(report).toContain("+after");
}, 20000);

test("a private key boundary withholds the affected patch while keeping other files reviewable", () => {
  const { root, write, git } = fixture(true);
  const key = [
    "-----BEGIN OPENSSH PRIVATE KEY-----",
    "SYNTHETIC_not_a_real_key",
    "-----END OPENSSH PRIVATE KEY-----",
  ].join("\n");
  write("bundle.txt", key);
  write("ok.ts", "export const ok = 42;\n");
  git("add", "-A");
  for (const format of formats) {
    const text = pack(root, { format, diff: "staged" });
    checkMasked(text);
    expect(text).toContain("bundle.txt");
    expect(text).toContain("export const ok");
    if (format === "json") {
      const entry = JSON.parse(text).files.find((f: { path: string }) => f.path === "bundle.txt");
      expect(entry.hunks).toEqual([]);
      expect(entry.header).toContain(mask);
    }
  }
}, 20000);

test("the serialized size after masking governs exact fits, expansion and omission", () => {
  const { root, write } = fixture();
  for (const value of ["x", "SYNTHETIC".repeat(250)]) {
    write("a.ts", `const password = "${value}"; // こんにちは 🚀\n`);
    for (const format of formats) {
      const full = pack(root, { format });
      checkMasked(full);
      const budget = estimateTokens(full);
      expect(pack(root, { format, budget })).toBe(full);
      const smaller = pack(root, { format, budget: budget - 1 });
      expect(estimateTokens(smaller)).toBeLessThan(budget);
      expect(smaller).not.toContain(mask);
      expect(smaller).toContain("a.ts");
    }
  }
});

test("separate hunks stay masked and are never partially included to meet a budget", () => {
  const { root, write, commit } = fixture(true);
  const gap = "function keep() {} // keep\n".repeat(20);
  write("ordinary.ts", `password=SYNTHETIC_old\n${gap}before\n`);
  commit();
  write("ordinary.ts", `password=SYNTHETIC_new\n${gap}secret=SYNTHETIC_second\n`);
  for (const format of formats) {
    const options = { format, diff: "unstaged" };
    const full = pack(root, options);
    checkMasked(full);
    expect(full.match(/\[REDACTED\]/g)).toHaveLength(3);
    const budget = estimateTokens(full);
    expect(pack(root, { ...options, budget })).toBe(full);
    const small = pack(root, { ...options, budget: budget - 1 });
    expect(estimateTokens(small)).toBeLessThan(budget);
    expect(small).not.toContain(mask);
    expect(small).not.toContain("SYNTHETIC");
  }
}, 20000);

test("built CLI masks stdout and --out, including staged credentials and quiet stderr", () => {
  const { root, write, file, git } = fixture(true);
  write("app.ts", 'const apiKey="SYNTHETIC_staged";');
  git("add", "app.ts");
  write("app.ts", 'const apiKey="SYNTHETIC_local";');
  const stdout = spawnSync(process.execPath, [cli], { cwd: root, encoding: "utf8" });
  expect(stdout.status).toBe(0);
  expect(stdout.stderr).toBe("");
  checkMasked(stdout.stdout);
  const disk = spawnSync(
    process.execPath,
    [cli, "--staged", "--format", "json", "--out", "review.json"],
    { cwd: root, encoding: "utf8" },
  );
  expect(disk.status).toBe(0);
  expect(disk.stderr + disk.stdout).toBe("");
  checkMasked(JSON.parse(readFileSync(file("review.json"), "utf8")).files[0].hunks[0]);
  expect(git("show", ":app.ts")).toContain("SYNTHETIC_staged");
}, 20000);

test("a failed CLI invocation avoids echoing recognized credentials in diagnostics", () => {
  const { root } = fixture();
  const result = spawnSync(process.execPath, [cli, "--api-key=SYNTHETIC_argument"], {
    cwd: root,
    encoding: "utf8",
  });
  expect(result.status).toBe(1);
  expect(result.stdout).toBe("");
  expect(result.stderr).not.toContain("SYNTHETIC");
  expect(result.stderr).toContain("--help");
}, 20000);
test("quoted JSON, TypeScript and shell-style assignments preserve useful neighboring code", () => {
  const input = [
    '{"api_key":"SYNTHETIC_a","port":8000,"clientSecret":"SYNTHETIC_b"}',
    "const password: string = 'SYNTHETIC_c\\'d';",
    "const ACCESS_TOKEN = `SYNTHETIC_d`;",
    "export AWS_SECRET_ACCESS_KEY=SYNTHETIC_e",
    "X-API-Key: SYNTHETIC_f",
    "password = \"SYNTHETIC_g\", token = 'SYNTHETIC_h'",
    "const tokenCount = 12;",
  ].join("\r\n");
  const out = redactText(input);
  checkMasked(out);
  expect(out.match(/\[REDACTED\]/g)).toHaveLength(8);
  expect(out).toContain('"port":8000');
  expect(out).toContain("const tokenCount = 12;");
  expect(out).toContain("const password: string = '[REDACTED]';");
  expect(out.split("\r\n")).toHaveLength(7);
  expect(redactText(out)).toBe(out);
});

test("leaves placeholders, direct env references, ordinary language and lookalikes unchanged", () => {
  const safe = [
    "const password = process.env.DB_PASSWORD;",
    "const apiKey = import.meta.env.VITE_API_KEY;",
    `client_secret: "\${CLIENT_SECRET}"`,
    'password: "<placeholder>"',
    'password = os.getenv("DB_PASSWORD")',
    "token=$TOKEN",
    "type Config = { password: string; tokenCount: number };",
    "const BYTES_PER_TOKEN = 3;",
    "const costPerToken = 0.0001;",
    "const passwordLength = 10; let tokenCount = 42;",
    'if (password === "example") return false;',
    "Basic authentication is optional.",
    "const pubKey = 'PUBLIC_KEY';",
    "-----BEGIN PUBLIC KEY-----",
    "1234567890abcdef1234567890abcdef12345678",
    "-----END PUBLIC KEY-----",
  ].join("\n");
  expect(redactText(safe)).toBe(safe);
});

test("recognizes token shapes away from assignments without treating all long strings as secrets", () => {
  const tokens = [
    ...["ghp_", "github_pat_", "glpat-", "sk-proj-", "sk_test_", "xoxb-"].map(
      (prefix) => `${prefix}SYNTHETIC_demo_only`,
    ),
    `AIza${"x".repeat(31)}SYNTHETIC`,
    `AKIA${"X".repeat(16)}`,
    "eyJSYNTHETIC.eyJSYNTHETIC.SYNTHETIC",
  ];
  for (const token of tokens)
    expect(redactText(`doSomething("${token}")`)).toBe('doSomething("[REDACTED]")');
});

test("recognizes HTTP credentials, URL user info and query tokens while keeping the host", () => {
  const result = redactText(
    [
      "Authorization: Bearer SYNTHETIC_test.123",
      'headers = {"Authorization": "Basic SYNTHETIC_header"}',
      "curl -H 'Authorization: Bearer SYNTHETIC_example'",
      "visit postgres://SYNTHETIC_user:SYNTHETIC%40pass@localhost:5432/db?ssl=true",
      "mongodb+srv://SYNTHETIC:abc@example.invalid/test",
      "https://example.invalid/?access_token=SYNTHETIC_key&limit=10",
      "Server=example;User Id=demo;Password=SYNTHETIC_sql;Encrypt=True",
    ].join("\n"),
  );
  checkMasked(result);
  expect(result).toContain("Bearer [REDACTED]");
  expect(result).toContain("postgres://[REDACTED]@localhost:5432/db?ssl=true");
  expect(result).toContain("mongodb+srv://[REDACTED]@example.invalid/test");
  expect(result).toContain("?access_token=[REDACTED]&limit=10");
  expect(result).toContain("Password=[REDACTED];Encrypt=True");
  expect(redactText(result)).toBe(result);
});

test("ambiguous block values and private keys with missing boundaries never expose the rest of the body", () => {
  for (const text of [
    "-----BEGIN RSA PRIVATE KEY-----\nSYNTHETIC_half",
    "SYNTHETIC_half\n-----END PRIVATE KEY-----",
    "-----BEGIN PGP PRIVATE KEY BLOCK-----\nSYNTHETIC_fake",
    'const token = process.env.TOKEN ||\n "SYNTHETIC_fallback";',
    "client_secret: |-\n  SYNTHETIC_first\n  SYNTHETIC_next",
    'const password =\n "SYNTHETIC_password";',
    'password = """SYNTHETIC_part\nSYNTHETIC_more"""',
    "const token = `SYNTHETIC_start\nSYNTHETIC_end`;",
    'const password = process.env.PASSWORD ?? "SYNTHETIC_fallback";',
  ])
    checkMasked(redactText(text));
});

test("if one hunk is ambiguous, no other fragment of the same patch is shown", () => {
  const result = redactPatch("review header\n", [
    "@@ -1 +1 @@\n-SYNTHETIC_before\n+SYNTHETIC_after\n",
    "@@ -50 +50 @@\n------END PRIVATE KEY-----\n+ok\n",
  ]);
  expect(result.hunks).toEqual([]);
  checkMasked(result.header);
  expect(result.header).toContain("review header");
});

test("long nonmatching input and deeply escaped literals remain bounded", () => {
  const normal = "x".repeat(200_000);
  expect(redactText(normal)).toBe(normal);
  const escaped = '\\"'.repeat(40000);
  expect(redactText(`password="${escaped}SYNTHETIC"`)).toBe('password="[REDACTED]"');
});

test("an invalid target containing a credential-like value is masked in the CLI error", () => {
  const { root } = fixture();
  const failed = spawnSync(process.execPath, [cli, "password=SYNTHETIC_missing_dir"], {
    cwd: root,
    encoding: "utf8",
  });
  expect(failed.status).toBe(1);
  expect(failed.stdout).toBe("");
  expect(failed.stderr).toContain("--help");
  expect(failed.stderr).not.toContain("SYNTHETIC");
}, 20000);

test("a masked body that cannot be split safely keeps the path and skips no unrelated file", () => {
  const { root, write } = fixture();
  write("safe.ts", "const count = 42;");
  write("settings.yml", "client_secret: |\n  SYNTHETIC_value\n  SYNTHETIC_continued\n");
  const result = pack(root, { format: "json" });
  checkMasked(result);
  const report = JSON.parse(result);
  expect(report.summary).toEqual({ included: 2, skippedCount: 0, skipped: [], unlisted: 0 });
  expect(result).toContain("settings.yml");
  expect(result).toContain("Content withheld");
  expect(result).toContain("const count = 42;");
});

test("oversized source is skipped before a speculative whole-file read, smaller entries still fit", () => {
  const { root, write } = fixture();
  write("src/large.ts", `const token = "${"SYNTHETIC".repeat(8000)}";`);
  write("small.md", "safe example");
  const report = pack(root, { format: "json", budget: 120 });
  expect(estimateTokens(report)).toBeLessThanOrEqual(120);
  expect(report).not.toContain("SYNTHETIC");
  expect(JSON.parse(report).files).toEqual([{ path: "small.md", content: "safe example" }]);
  expect(JSON.parse(report).summary.skipped).toEqual(["src/large.ts"]);
});
