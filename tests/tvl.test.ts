import { describe, expect, it } from "vitest";
import { buildUsdPrices, estimateTvlUsd, formatUsdEstimate, rawToNumber } from "../src/tvl";
import type { Address } from "viem";

const USDT = "0x0000000000000000000000000000000000000001" as Address;
const N42 = "0x0000000000000000000000000000000000000042" as Address;
const FISH = "0x000000000000000000000000000000000000000f" as Address;
const MARV = "0x000000000000000000000000000000000000000a" as Address;

function pool(
  a: Address,
  b: Address,
  ra: bigint,
  rb: bigint,
  da = 18,
  db = 18,
  thin = false,
) {
  return {
    token0: a,
    token1: b,
    reserve0: ra,
    reserve1: rb,
    token0Info: { address: a, decimals: da },
    token1Info: { address: b, decimals: db },
    thin,
  };
}

const e18 = (n: number) => BigInt(n) * 10n ** 18n;

describe("rawToNumber", () => {
  it("decimals を戻す", () => {
    expect(rawToNumber(e18(2), 18)).toBe(2);
    expect(rawToNumber(1_500_000n, 6)).toBe(1.5);
  });
});

describe("buildUsdPrices / estimateTvlUsd", () => {
  it("USDT/42 から 42 価格と TVL を推定する", () => {
    const usdt42 = pool(USDT, N42, e18(8000), e18(20000)); // 0.4 USD / 42
    const fish42 = pool(FISH, N42, e18(1000), e18(2000));
    const { prices, usdPer42 } = buildUsdPrices([usdt42, fish42], USDT, N42);
    expect(usdPer42).toBeCloseTo(0.4, 8);
    expect(prices.get(N42.toLowerCase())).toBeCloseTo(0.4, 8);
    expect(prices.get(FISH.toLowerCase())).toBeCloseTo(0.8, 8);
    // USDT 8000 + 42 20000*0.4 = 16000
    expect(estimateTvlUsd(usdt42, prices)).toBeCloseTo(16_000, 4);
    // FISH 1000*0.8 + 42 2000*0.4 = 1600
    expect(estimateTvlUsd(fish42, prices)).toBeCloseTo(1_600, 4);
  });

  it("薄いプールは価格発見に使わない", () => {
    const thin = pool(USDT, N42, 1n, 1n, 18, 18, true);
    const { usdPer42 } = buildUsdPrices([thin], USDT, N42);
    expect(usdPer42).toBeNull();
  });

  it("片側だけ価格があるときは 2 倍で推定する", () => {
    const prices = new Map<string, number>([[USDT.toLowerCase(), 1]]);
    const p = pool(USDT, MARV, e18(100), e18(50_000));
    expect(estimateTvlUsd(p, prices)).toBeCloseTo(200, 4);
  });

  it("価格が全く無いときは null", () => {
    const prices = new Map<string, number>();
    expect(estimateTvlUsd(pool(FISH, MARV, e18(1), e18(1)), prices)).toBeNull();
  });
});

describe("formatUsdEstimate", () => {
  it("桁に応じて省略する", () => {
    expect(formatUsdEstimate(null)).toBe("—");
    expect(formatUsdEstimate(0)).toBe("$0");
    expect(formatUsdEstimate(0.4)).toBe("< $1");
    expect(formatUsdEstimate(12_345)).toBe("$12.3K");
    expect(formatUsdEstimate(2_500_000)).toBe("$2.5M");
    expect(formatUsdEstimate(890)).toBe("$890");
  });
});
