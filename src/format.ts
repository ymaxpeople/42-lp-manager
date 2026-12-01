import { formatUnits } from "./math";

const JST = "Asia/Tokyo";

export function shortAddr(addr: string, size = 6): string {
  if (!addr) return "";
  return `${addr.slice(0, size + 2)}…${addr.slice(-4)}`;
}

export function formatToken(value: bigint, decimals: number, symbol: string, maxFrac = 6): string {
  return `${formatUnits(value, decimals, maxFrac)} ${symbol}`;
}

export function formatSharePct(lp: bigint, total: bigint): string {
  if (total === 0n || lp === 0n) return "0%";
  const bps = (lp * 1_000_000n) / total; // 4 小数の % 相当
  const pct = Number(bps) / 10_000;
  if (pct < 0.0001) return "<0.0001%";
  return `${pct.toFixed(4).replace(/0+$/, "").replace(/\.$/, "")}%`;
}

export function formatJst(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: JST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")} JST`;
}

export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
