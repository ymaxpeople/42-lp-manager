import type { Address } from "viem";
import { formatUnits } from "./math";

export type TvlPool = {
  token0: Address;
  token1: Address;
  reserve0: bigint;
  reserve1: bigint;
  token0Info: { decimals: number; address: Address };
  token1Info: { decimals: number; address: Address };
  thin: boolean;
};

/** raw を概算の Number に（推定表示用。巨大値は精度を落とす）。 */
export function rawToNumber(raw: bigint, decimals: number): number {
  if (raw <= 0n) return 0;
  const text = formatUnits(raw, decimals, Math.min(decimals, 8));
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
}

/**
 * USDT=1 を起点に、USDT/42 と主要ペアからトークンの USD 価格を推定する。
 * 薄いプールは価格発見に使わない。
 */
export function buildUsdPrices(
  pools: TvlPool[],
  usdt: Address,
  token42: Address,
): { prices: Map<string, number>; usdPer42: number | null } {
  const prices = new Map<string, number>();
  const u = usdt.toLowerCase();
  const n42 = token42.toLowerCase();
  prices.set(u, 1);

  const useful = pools.filter((p) => !p.thin && p.reserve0 > 0n && p.reserve1 > 0n);

  const apply = (base: string, quoteAddr: string, baseAmt: number, quoteAmt: number) => {
    const px = prices.get(base);
    if (px == null || !(baseAmt > 0) || !(quoteAmt > 0)) return;
    if (!prices.has(quoteAddr)) prices.set(quoteAddr, (baseAmt * px) / quoteAmt);
  };

  for (const p of useful) {
    const a0 = p.token0.toLowerCase();
    const a1 = p.token1.toLowerCase();
    const r0 = rawToNumber(p.reserve0, p.token0Info.decimals);
    const r1 = rawToNumber(p.reserve1, p.token1Info.decimals);
    if ((a0 === u && a1 === n42) || (a1 === u && a0 === n42)) {
      const usdtAmt = a0 === u ? r0 : r1;
      const amt42 = a0 === n42 ? r0 : r1;
      if (amt42 > 0) prices.set(n42, usdtAmt / amt42);
    }
    apply(a0, a1, r0, r1);
    apply(a1, a0, r1, r0);
  }
  // 2 周目（42 や FISH が乗ってから別ペアへ伝播）
  for (const p of useful) {
    const a0 = p.token0.toLowerCase();
    const a1 = p.token1.toLowerCase();
    const r0 = rawToNumber(p.reserve0, p.token0Info.decimals);
    const r1 = rawToNumber(p.reserve1, p.token1Info.decimals);
    apply(a0, a1, r0, r1);
    apply(a1, a0, r1, r0);
  }

  return { prices, usdPer42: prices.get(n42) ?? null };
}

/**
 * 両側に価格があれば合計、片側だけなら 50/50 とみなして 2 倍。
 * 価格が無ければ null（「推定不可」）。
 */
export function estimateTvlUsd(pool: TvlPool, prices: Map<string, number>): number | null {
  const r0 = rawToNumber(pool.reserve0, pool.token0Info.decimals);
  const r1 = rawToNumber(pool.reserve1, pool.token1Info.decimals);
  const p0 = prices.get(pool.token0.toLowerCase());
  const p1 = prices.get(pool.token1.toLowerCase());
  if (p0 != null && p1 != null) return r0 * p0 + r1 * p1;
  if (p0 != null && r0 > 0) return 2 * r0 * p0;
  if (p1 != null && r1 > 0) return 2 * r1 * p1;
  return null;
}

export function formatUsdEstimate(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs === 0) return "$0";
  if (abs < 1) return "< $1";
  const fmt = (n: number, d: number) => {
    const s = n.toFixed(d);
    return s.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
  };
  if (abs >= 1_000_000) return `$${fmt(value / 1_000_000, 2)}M`;
  if (abs >= 10_000) return `$${fmt(value / 1_000, 1)}K`;
  if (abs >= 1_000) return `$${Math.round(value).toLocaleString("en-US")}`;
  return `$${fmt(value, 0)}`;
}
