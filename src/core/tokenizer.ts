/**
 * A model-independent estimate for mixed source code, not a BPE tokenizer.
 * Charge one token per three UTF-8 bytes, rounding up once for the whole document.
 * Often conservative for English comments, less so for punctuation, numbers,
 * encoded data and non-Latin text. No fixed error bound applies across models.
 * Buffer.byteLength avoids allocating an encoded copy of the string.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, "utf8") / BYTES_PER_TOKEN);
}

const BYTES_PER_TOKEN = 3;

export function byteBudget(tokens: number): number {
  if (
    !Number.isSafeInteger(tokens) ||
    tokens < 1 ||
    tokens > Number.MAX_SAFE_INTEGER / BYTES_PER_TOKEN
  ) {
    throw new Error("--budget must be a positive integer within the supported range.");
  }
  return tokens * BYTES_PER_TOKEN;
}

export const defaultBudget = 12000;

export interface Limits {
  budget?: number;
  maxBytes?: number;
}

// Reject fractional values, scientific notation and silent Number rounding.
export function parseLimit(value: string, flag: "--max-bytes" | "--budget"): number {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(`${flag} requires a positive whole number in decimal notation.`);
  }
  return Number(value);
}

export function resolveLimit({ budget, maxBytes }: Limits): number {
  if (maxBytes === undefined) return byteBudget(budget ?? defaultBudget);
  if (budget !== undefined) throw new Error("Choose either --budget or --max-bytes.");
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1)
    throw new Error("--max-bytes requires a positive safe integer.");
  return maxBytes;
}
