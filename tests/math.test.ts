import { describe, expect, it } from "vitest";
import {
  amountMin,
  capSpendable,
  deadlineUnix,
  formatUnits,
  gasReserveWei,
  lpAmountFromBps,
  MathError,
  optimalAddAmounts,
  parseSlippageBps,
  parseUnits,
  quote,
  shareBps,
  shareOfReserve,
} from "../src/math";

describe("quote", () => {
  it("Uniswap V2 と同じ比で換算する", () => {
    expect(quote(1_000n, 2_000n, 8_000n)).toBe(4_000n);
    expect(quote(1n, 100n, 50n)).toBe(0n); // 整数割り切り
  });
  it("リザーブ 0 はエラー", () => {
    expect(() => quote(1n, 0n, 1n)).toThrow(MathError);
    expect(() => quote(0n, 1n, 1n)).toThrow(MathError);
  });
});

describe("optimalAddAmounts", () => {
  it("空プールでは希望量をそのまま使う", () => {
    expect(optimalAddAmounts(10n, 20n, 0n, 0n)).toEqual({ amountA: 10n, amountB: 20n });
  });
  it("A 基準が収まるとき B を削る", () => {
    // reserve 100:200, want 50 and 200 → B optimal = 100
    expect(optimalAddAmounts(50n, 200n, 100n, 200n)).toEqual({ amountA: 50n, amountB: 100n });
  });
  it("B 基準になるとき A を削る", () => {
    // reserve 100:200, want 50 and 50 → B optimal = 100 > 50, so A = 25
    expect(optimalAddAmounts(50n, 50n, 100n, 200n)).toEqual({ amountA: 25n, amountB: 50n });
  });
});

describe("amountMin / slippage", () => {
  it("0.5% は 50 bps", () => {
    expect(parseSlippageBps("0.5")).toBe(50n);
    expect(parseSlippageBps("0.50")).toBe(50n);
    expect(amountMin(1_000_000n, 50n)).toBe(995_000n);
  });
  it("0% なら同額、100% 以上は 0", () => {
    expect(amountMin(100n, 0n)).toBe(100n);
    expect(amountMin(100n, 10_000n)).toBe(0n);
  });
  it("範囲外はエラー", () => {
    expect(() => parseSlippageBps("-1")).toThrow(MathError);
    expect(() => parseSlippageBps("51")).toThrow(MathError);
  });
});

describe("LP から原資産", () => {
  it("シェアどおりに配分する", () => {
    expect(shareOfReserve(25n, 100n, 1_000n)).toBe(250n);
    expect(shareOfReserve(0n, 100n, 1_000n)).toBe(0n);
    expect(shareOfReserve(10n, 0n, 1_000n)).toBe(0n);
  });
  it("割合指定で LP 量を出す", () => {
    expect(lpAmountFromBps(1_000n, 5_000n)).toBe(500n);
    expect(lpAmountFromBps(1_000n, 10_000n)).toBe(1_000n);
    expect(lpAmountFromBps(1_000n, 0n)).toBe(0n);
  });
  it("shareBps", () => {
    expect(shareBps(1n, 4n)).toBe(2_500n);
  });
});

describe("parse/format units", () => {
  it("decimals を往復できる", () => {
    expect(parseUnits("1.5", 18)).toBe(1_500_000_000_000_000_000n);
    expect(parseUnits("1.23", 6)).toBe(1_230_000n);
    expect(formatUnits(1_230_000n, 6, 6)).toBe("1.23");
    expect(formatUnits(1_000_000_000_000_000_000n, 18, 2)).toBe("1");
  });
  it("余分な小数は切り捨て", () => {
    expect(parseUnits("1.234567", 2)).toBe(123n);
  });
});

describe("gas reserve / deadline", () => {
  it("大きい方を残す", () => {
    expect(gasReserveWei(1n, 100n, 1_000n)).toBe(1_000n);
    expect(gasReserveWei(20n, 100n, 1_000n)).toBe(2_000n);
    expect(capSpendable(5_000n, 1_000n)).toBe(4_000n);
    expect(capSpendable(500n, 1_000n)).toBe(0n);
  });
  it("deadline は分から unix へ", () => {
    expect(deadlineUnix(20, 1_000)).toBe(2_200n);
    expect(() => deadlineUnix(0, 1_000)).toThrow(MathError);
  });
});
