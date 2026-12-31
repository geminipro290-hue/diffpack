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
