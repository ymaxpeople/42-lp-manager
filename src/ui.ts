import { explorerAddress, isNative42 } from "./chain";
import { escapeHtml, shortAddr } from "./format";
import type { TokenInfo } from "./data";

export function tokenHue(addr: string): number {
  const a = addr.toLowerCase().replace(/^0x/, "");
  let h = 0;
  for (let i = 0; i < a.length; i += 2) h = (h * 33 + parseInt(a.slice(i, i + 2) || "0", 16)) % 360;
  return h;
}

const KNOWN: Record<string, { hue: number; sat: string; lit: string; fg: string }> = {
  "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee": { hue: 42, sat: "82%", lit: "48%", fg: "#1a1408" },
  "0xc2684966e5c95b2bc636fb4a1f3da9ad23d94753": { hue: 152, sat: "45%", lit: "38%", fg: "#e8fff4" },
  "0x2c32120a12b754272d9e85c57f64b50ca2c43513": { hue: 192, sat: "58%", lit: "38%", fg: "#e8fbff" },
  "0xd0f48123638bd243c3a0ee49d0d7beb7404f9de4": { hue: 28, sat: "70%", lit: "46%", fg: "#1a1408" },
  "0xe8acdeb154eb5a5b017a196af72dd9388efef18f": { hue: 4, sat: "62%", lit: "42%", fg: "#fff0f0" },
};

function palette(addr: string): { bg: string; fg: string } {
  const known = KNOWN[addr.toLowerCase()];
  if (known) return { bg: `hsl(${known.hue} ${known.sat} ${known.lit})`, fg: known.fg };
  const h = tokenHue(addr);
  return { bg: `hsl(${h} 42% 36%)`, fg: "#f6f7f8" };
}

export function initials(symbol: string): string {
  const s = symbol.replace(/（.*?）/g, "").trim();
  if (!s) return "?";
  if (/^\d/.test(s)) return s.slice(0, 2);
  const letters = s.replace(/[^A-Za-z0-9ぁ-んァ-ン一-龥]/g, "");
  return (letters || s).slice(0, 2).toUpperCase();
}

export function avatarHtml(token: Pick<TokenInfo, "address" | "symbol">, size: "sm" | "md" | "lg" = "md"): string {
  const { bg, fg } = palette(token.address);
  const label = isNative42(token.address) ? "42" : initials(token.symbol);
  return `<span class="avatar avatar-${size}" title="${escapeHtml(token.symbol)}" style="background:${bg};color:${fg}">${escapeHtml(label)}</span>`;
}

export function pairIconsHtml(
  a: Pick<TokenInfo, "address" | "symbol">,
  b: Pick<TokenInfo, "address" | "symbol">,
  size: "sm" | "md" | "lg" = "md",
): string {
  return `<span class="pair-icons pair-icons-${size}">${avatarHtml(a, size)}${avatarHtml(b, size)}</span>`;
}

export function addrChip(addr: string, opts?: { label?: string; size?: number }): string {
  const vis = opts?.label ?? shortAddr(addr, opts?.size ?? 4);
  return `<span class="addr-chip" title="${escapeHtml(addr)}">
    <span class="mono">${escapeHtml(vis)}</span>
    <button type="button" class="icon-btn" data-copy="${escapeHtml(addr)}" aria-label="アドレスをコピー">${copyIcon()}</button>
    <a class="icon-btn" href="${explorerAddress(addr)}" target="_blank" rel="noopener" aria-label="explorer で開く">${extIcon()}</a>
  </span>`;
}

export function copyIcon(): string {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
}

export function extIcon(): string {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 4h6v6"/><path d="M10 14 20 4"/><path d="M20 14v6H4V4h6"/></svg>`;
}

export function searchIcon(): string {
  return `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3-3"/></svg>`;
}

export function toast(message: string, kind: "ok" | "err" | "info" = "ok"): void {
  const root = document.getElementById("toasts");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  root.appendChild(el);
  window.setTimeout(() => {
    el.classList.add("toast-out");
    window.setTimeout(() => el.remove(), 280);
  }, 2800);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast("コピーしました", "ok");
    return true;
  } catch {
    toast("コピーできませんでした", "err");
    return false;
  }
}
