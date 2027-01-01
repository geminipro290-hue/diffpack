import { randomUUID } from "node:crypto";
import {
  closeSync,
  linkSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, parse } from "node:path";
import { isSensitivePath } from "./privacy.js";
import { completeReport, reportFile } from "./reports.js";

export function checkOutput(path: string) {
  if (isSensitivePath(path)) throw new Error("Refusing to write --out to a protected path.");
  if (
    process.platform === "win32" &&
    (path.slice(parse(path).root.length).includes(":") ||
      /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)|[. ]$/i.test(basename(path)))
  ) {
    throw new Error("Invalid Windows --out filename.");
  }
}

// Called only after the pack fits. A new name is published exclusively, so a
// file appearing after the first check cannot be replaced by the default path.
export function saveReport(path: string, text: string, force = false) {
  checkOutput(path);
  const before = lstatSync(path, { throwIfNoEntry: false, bigint: true });
  if (before) {
    if (!before.isFile() || before.nlink !== 1n)
      throw new Error("--out refuses links, directories and special files.");
    if (!force)
      throw new Error(
        "--out already exists. Use a new name or --force to replace a diffpack report.",
      );
    if (!reportFile(path) || !completeReport(readFileSync(path, "utf8")))
      throw new Error("--force only replaces a recognizable diffpack report.");
  }
  const temp = join(dirname(path), `.diffpack-${randomUUID()}.tmp`);
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, text, "utf8");
    } finally {
      closeSync(fd);
    }
    if (!before) {
      linkSync(temp, path);
    } else {
      const current = lstatSync(path, { bigint: true });
      if (
        !current.isFile() ||
        current.nlink !== 1n ||
        current.dev !== before.dev ||
        current.ino !== before.ino ||
        current.ctimeNs !== before.ctimeNs
      ) {
        throw new Error("--out changed during the write. Retry with a new filename.");
      }
      renameSync(temp, path);
    }
  } finally {
    rmSync(temp, { force: true });
  }
}
