import { defineChain, type Hex } from "viem";

/** Don't Panic Finance / Infinite Drive (42 チェーン) の既知アドレス。出典は README を参照。 */

export const CHAIN_ID = 421018;
export const CHAIN_ID_HEX = "0x66c9a" as const;

export const RPC_URLS = [
  "https://evm.infinitedrive.xyz",
  "https://evm-rpc.infinitedrive.xyz",
  "https://evm-rpc-infinite.mschihuahua.org",
  "https://evm-rpc.infinitepanda.xyz",
] as const;

export const EXPLORER_URL = "https://scan.infinitedrive.xyz";

export const FACTORY_ADDRESS = "0x3157C6AcA800D507af95Ab1466adBA3A6F11eE1a" as const;
export const ROUTER_ADDRESS = "0xBF07dFE35746894bAe373f63f4Bf2379F9BaFEc0" as const;

/** Router.WETH()。ネイティブ 42 の ERC-20 表現（Improbability / 42）。 */
export const TOKEN_42_ADDRESS = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" as const;

/** ブリッジ USDT（decimals は on-chain で 18）。TVL 推定のアンカー。 */
export const USDT_ADDRESS = "0xC2684966e5c95B2bc636FB4a1f3Da9Ad23d94753" as const;

/** 公式 TOWEL ラッパー（Deep Thought Labs Towel.sol）。42 LP の片側ではない。 */
export const TOWEL_ADDRESS = "0xD0f48123638BD243C3a0eE49D0D7BEb7404F9DE4" as const;

/** 同名の別トークン。実装は unverified。公式ラッパーとしては扱わない。 */
export const TOWEL_OTHER_ADDRESS = "0xE8aCDEB154eb5a5b017a196aF72dd9388efeF18f" as const;

export const LOCKER_ADDRESS = "0x71B138382598fbC4b890d2D20A14f9DEdB1430e0" as const;

export const INIT_CODE_HASH =
  "0xe6eaa289ae86570433ee16c8dbbe5a884879c83a48b016a35672c8d9223d3751" as Hex;

export const NATIVE_DECIMALS = 18;
export const DEFAULT_SLIPPAGE_BPS = 50; // 0.5%
export const DEFAULT_DEADLINE_MINUTES = 20;

/** 42 を流動性に出すとき、ガス用に残す下限（wei）。見積もりと大きい方を使う。 */
export const MIN_GAS_RESERVE_WEI = 20_000_000_000_000_000n; // 0.02 42
export const GAS_LIMIT_HEADROOM = 500_000n;

export const LP_NAME = "Nutri-Matic V2";
export const LP_SYMBOL = "NUTRI-V2";

export const infiniteDrive = defineChain({
  id: CHAIN_ID,
  name: "Infinite Drive",
  nativeCurrency: { name: "Improbability", symbol: "42", decimals: NATIVE_DECIMALS },
  rpcUrls: {
    default: { http: [...RPC_URLS] },
  },
  blockExplorers: {
    default: { name: "Infinite Drive Scan", url: EXPLORER_URL },
  },
});

export function explorerTx(hash: string): string {
  return `${EXPLORER_URL}/tx/${hash}`;
}

export function explorerAddress(addr: string): string {
  return `${EXPLORER_URL}/address/${addr}`;
}

export function isNative42(addr: string): boolean {
  return addr.toLowerCase() === TOKEN_42_ADDRESS.toLowerCase();
}

export function isOfficialTowel(addr: string): boolean {
  return addr.toLowerCase() === TOWEL_ADDRESS.toLowerCase();
}

export function isOtherTowel(addr: string): boolean {
  return addr.toLowerCase() === TOWEL_OTHER_ADDRESS.toLowerCase();
}

export function towelKind(addr: string): "official" | "other" | null {
  if (isOfficialTowel(addr)) return "official";
  if (isOtherTowel(addr)) return "other";
  return null;
}

export const WALLET_ADD_CHAIN_PARAMS = {
  chainId: CHAIN_ID_HEX,
  chainName: "Infinite Drive",
  nativeCurrency: { name: "Improbability", symbol: "42", decimals: NATIVE_DECIMALS },
  rpcUrls: [...RPC_URLS],
  blockExplorerUrls: [EXPLORER_URL],
};
