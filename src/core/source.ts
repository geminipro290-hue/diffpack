import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
} from "node:fs";
import { reportPrefix } from "./reports.js";

export interface SourceSnapshot {
  size: number;
  mtimeMs: number;
  identity: string;
  digest: string;
}

function changed(): never {
  throw new Error("A source file changed during packing. Wait for writes to finish and retry.");
}

// A pathname can point to a different file after an editor saves by rename.
function identity(stat: BigIntStats | undefined): string {
  if (!stat?.isFile()) changed();
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function atPath(path: string) {
  return lstatSync(path, { bigint: true, throwIfNoEntry: false });
}

function withFile<T>(path: string, expected: string, read: (fd: number) => T): T {
  // Avoid following a new leaf symlink or blocking on a FIFO where supported.
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  try {
    const fd = openSync(path, flags);
    try {
      const current = () => identity(fstatSync(fd, { bigint: true }));
      if (current() !== expected) changed();
      const result = read(fd);
      if (current() !== expected || identity(atPath(path)) !== expected) changed();
      return result;
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP" || code === "EISDIR") changed();
    throw error;
  }
}

export function hasBinaryControls(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 && code !== 9 && code !== 10 && code !== 12 && code !== 13) return true;
  }
  return false;
}

// Read at most the size observed at the start, even if a writer keeps appending.
// Hash the same blocks checked for UTF-8 and binary data without caching the contents.
export function inspectSource(path: string, buffer: Buffer): SourceSnapshot | undefined {
  const stat = atPath(path);
  if (!stat?.isFile()) changed();
  const expected = identity(stat);
  const size = Number(stat.size);
  return withFile(path, expected, (fd) => {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const hash = createHash("sha256");
    try {
      for (let left = size; left > 0; ) {
        const count = readSync(fd, buffer, 0, Math.min(left, buffer.length), null);
        if (!count) changed();
        const block = buffer.subarray(0, count);
        const text = decoder.decode(block, { stream: true });
        if ((left === size && reportPrefix(text)) || hasBinaryControls(text)) return;
        hash.update(block);
        left -= count;
      }
      decoder.decode();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ERR_ENCODING_INVALID_ENCODED_DATA") return;
      throw error;
    }
    return {
      identity: expected,
      size,
      mtimeMs: Number(stat.mtimeNs) / 1e6,
      digest: hash.digest("hex"),
    };
  });
}

// A coarse filesystem clock can miss a same-length edit. Only release bytes
// that match the stream the scanner actually screened.
export function readSource(path: string, source: SourceSnapshot): string {
  if (identity(atPath(path)) !== source.identity) changed();
  const content = withFile(path, source.identity, (fd) => {
    const bytes = Buffer.allocUnsafe(source.size);
    for (let offset = 0; offset < bytes.length; ) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!count) changed();
      offset += count;
    }
    return bytes;
  });
  if (createHash("sha256").update(content).digest("hex") !== source.digest) changed();
  return content.toString("utf8");
}
