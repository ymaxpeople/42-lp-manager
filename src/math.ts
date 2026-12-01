/** Uniswap V2 互換の数量計算。すべて整数（wei / raw）。 */

export const BPS_DENOM = 10_000n;

export class MathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MathError";
  }
}

export function quote(amountA: bigint, reserveA: bigint, reserveB: bigint): bigint {
  if (amountA <= 0n) throw new MathError("投入量が 0 です");
  if (reserveA <= 0n || reserveB <= 0n) throw new MathError("リザーブが不足しています");
  return (amountA * reserveB) / reserveA;
}

/** 希望量とリザーブ比から、実際に投入される最適な量を決める（Router._addLiquidity と同じ）。 */
export function optimalAddAmounts(
  amountADesired: bigint,
  amountBDesired: bigint,
  reserveA: bigint,
  reserveB: bigint,
): { amountA: bigint; amountB: bigint } {
  if (amountADesired <= 0n || amountBDesired <= 0n) {
    throw new MathError("投入量が 0 です");
  }
  if (reserveA === 0n && reserveB === 0n) {
    return { amountA: amountADesired, amountB: amountBDesired };
  }
  if (reserveA <= 0n || reserveB <= 0n) {
    throw new MathError("リザーブが片側だけ 0 です");
  }
  const amountBOptimal = quote(amountADesired, reserveA, reserveB);
  if (amountBOptimal <= amountBDesired) {
    return { amountA: amountADesired, amountB: amountBOptimal };
  }
  const amountAOptimal = quote(amountBDesired, reserveB, reserveA);
  return { amountA: amountAOptimal, amountB: amountBDesired };
}

export function amountMin(amount: bigint, slippageBps: bigint): bigint {
  if (slippageBps < 0n) throw new MathError("スリッページが不正です");
  if (slippageBps >= BPS_DENOM) return 0n;
  if (amount <= 0n) return 0n;
  return (amount * (BPS_DENOM - slippageBps)) / BPS_DENOM;
}

/** LP 残高がプールの準備金に占める分。totalSupply が 0 なら 0。 */
export function shareOfReserve(lpAmount: bigint, totalSupply: bigint, reserve: bigint): bigint {
  if (lpAmount < 0n || totalSupply < 0n || reserve < 0n) throw new MathError("負の数量です");
  if (totalSupply === 0n || lpAmount === 0n) return 0n;
  return (lpAmount * reserve) / totalSupply;
}

export function shareBps(lpAmount: bigint, totalSupply: bigint): bigint {
  if (totalSupply === 0n || lpAmount === 0n) return 0n;
  return (lpAmount * BPS_DENOM) / totalSupply;
}

/** 解除する LP 量（割合は 0–10000 bps）。 */
export function lpAmountFromBps(balance: bigint, bps: bigint): bigint {
  if (bps <= 0n) return 0n;
  if (bps >= BPS_DENOM) return balance;
  return (balance * bps) / BPS_DENOM;
}

export function parseSlippageBps(percentText: string): bigint {
  const t = percentText.trim();
  if (!t) throw new MathError("スリッページを入力してください");
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || n > 50) {
    throw new MathError("スリッページは 0〜50% で指定してください");
  }
  return BigInt(Math.round(n * 100));
}

/** 人間向け小数文字を raw 整数へ。decimals を超える桁は切り捨て。 */
export function parseUnits(text: string, decimals: number): bigint {
  const t = text.trim().replace(/,/g, "");
  if (!t) throw new MathError("数量を入力してください");
  if (!/^\d+(\.\d+)?$/.test(t)) throw new MathError("数量の形式が不正です");
  const [whole, frac = ""] = t.split(".");
  const fracPadded = (frac + "0".repeat(decimals)).slice(0, decimals);
  const raw = (whole || "0") + fracPadded;
  return BigInt(raw.replace(/^0+(?=\d)/, "") || "0");
}

export function formatUnits(value: bigint, decimals: number, maxFrac = 8): string {
  if (decimals < 0) throw new MathError("decimals が不正です");
  const neg = value < 0n;
  const v = neg ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  let frac = (v % base).toString().padStart(decimals, "0");
  if (maxFrac < decimals) frac = frac.slice(0, maxFrac);
  frac = frac.replace(/0+$/, "");
  const s = frac.length ? `${whole.toString()}.${frac}` : whole.toString();
  return neg ? `-${s}` : s;
}

export function deadlineUnix(minutesFromNow: number, nowSec = Math.floor(Date.now() / 1000)): bigint {
  if (!Number.isFinite(minutesFromNow) || minutesFromNow <= 0 || minutesFromNow > 24 * 60) {
    throw new MathError("期限は 1 分〜24 時間で指定してください");
  }
  return BigInt(nowSec + Math.round(minutesFromNow * 60));
}

export function gasReserveWei(gasPriceWei: bigint, headroomGas: bigint, minimum: bigint): bigint {
  const est = gasPriceWei * headroomGas;
  return est > minimum ? est : minimum;
}

export function capSpendable(balance: bigint, reserve: bigint): bigint {
  if (balance <= reserve) return 0n;
  return balance - reserve;
}
