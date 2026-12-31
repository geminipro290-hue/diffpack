import { expect, test } from "vitest";
import { byteBudget, estimateTokens } from "../src/core/tokenizer.js";

test.each([
  ["", 0],
  ["a", 1],
  ["abc", 1],
  ["abcd", 2],
  ["字", 1],
  ["🚀", 2],
  ["ééé", 2],
] as const)("counts UTF-8 bytes in %j and rounds up just once", (text, expected) => {
  expect(estimateTokens(text)).toBe(expected);
});

test("the budget conversion matches exact boundaries", () => {
  const value = "x".repeat(byteBudget(12000));
  expect(estimateTokens(value)).toBe(12000);
  expect(estimateTokens(`${value}x`)).toBe(12001);
});

test.each([0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER])("rejects invalid budget %s", (value) => {
  expect(() => byteBudget(value)).toThrow("--budget");
});
