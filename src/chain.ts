import { defineChain, type Address, type Chain, type Hex } from "viem";

/** Don't Panic Finance / Infinite Drive のネットワーク設定。出典は README を参照。 */

export type NetworkId = "mainnet" | "testnet";

export type CommunityFaucet = {
  url: string;
  label: string;
  official: false;
  note: string;
};

export type NetworkConfig = {
  id: NetworkId;
  chainId: number;
  chainIdHex: `0x${string}`;
  chainName: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: readonly string[];
  explorerUrl: string;
  explorerName: string;
  factory: Address;
  router: Address;
  token42: Address;
  usdt: Address | null;
  towelOfficial: Address | null;
  towelOther: Address | null;
  locker: Address | null;
  faucet: CommunityFaucet | null;
  viemChain: Chain;
  walletAddChainParams: {
    chainId: `0x${string}`;
    chainName: string;
    nativeCurrency: { name: string; symbol: string; decimals: number };
    rpcUrls: string[];
    blockExplorerUrls: string[];
  };
};

export const NATIVE_DECIMALS = 18;
export const DEFAULT_SLIPPAGE_BPS = 50; // 0.5%
export const DEFAULT_DEADLINE_MINUTES = 20;

/** ネイティブを流動性に出すとき、ガス用に残す下限（wei）。見積もりと大きい方を使う。 */
export const MIN_GAS_RESERVE_WEI = 20_000_000_000_000_000n; // 0.02
export const GAS_LIMIT_HEADROOM = 500_000n;

export const LP_NAME = "Nutri-Matic V2";
export const LP_SYMBOL = "NUTRI-V2";

/** Router.WETH()。両ネットワークで同一アドレス。 */
export const TOKEN_42_ADDRESS = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" as Address;

export const INIT_CODE_HASH =
  "0xe6eaa289ae86570433ee16c8dbbe5a884879c83a48b016a35672c8d9223d3751" as Hex;

export const NETWORK_STORAGE_KEY = "42-lp-manager-network";

const HTTP_FETCH = {
  headers: { "User-Agent": "42-lp-manager/0.1 (readonly)" },
} as const;

function makeViemChain(cfg: {
  id: number;
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: readonly string[];
  explorerUrl: string;
  explorerName: string;
}): Chain {
  return defineChain({
    id: cfg.id,
    name: cfg.name,
    nativeCurrency: cfg.nativeCurrency,
    rpcUrls: { default: { http: [...cfg.rpcUrls] } },
    blockExplorers: { default: { name: cfg.explorerName, url: cfg.explorerUrl } },
  });
}

function walletParams(cfg: {
  chainIdHex: `0x${string}`;
  chainName: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: readonly string[];
  explorerUrl: string;
}) {
  return {
    chainId: cfg.chainIdHex,
    chainName: cfg.chainName,
    nativeCurrency: { ...cfg.nativeCurrency },
    rpcUrls: [...cfg.rpcUrls],
    blockExplorerUrls: [cfg.explorerUrl],
  };
}

const MAINNET_RPCS = [
  "https://evm.infinitedrive.xyz",
  "https://evm-rpc.infinitedrive.xyz",
  "https://evm-rpc-infinite.mschihuahua.org",
  "https://evm-rpc.infinitepanda.xyz",
] as const;

const MAINNET_EXPLORER = "https://scan.infinitedrive.xyz";
const MAINNET_NATIVE = { name: "Improbability", symbol: "42", decimals: NATIVE_DECIMALS };

export const MAINNET: NetworkConfig = {
  id: "mainnet",
  chainId: 421018,
  chainIdHex: "0x66c9a",
  chainName: "Infinite Drive",
  nativeCurrency: MAINNET_NATIVE,
  rpcUrls: MAINNET_RPCS,
  explorerUrl: MAINNET_EXPLORER,
  explorerName: "Infinite Drive Scan",
  factory: "0x3157C6AcA800D507af95Ab1466adBA3A6F11eE1a",
  router: "0xBF07dFE35746894bAe373f63f4Bf2379F9BaFEc0",
  token42: TOKEN_42_ADDRESS,
  usdt: "0xC2684966e5c95B2bc636FB4a1f3Da9Ad23d94753",
  towelOfficial: "0xD0f48123638BD243C3a0eE49D0D7BEb7404F9DE4",
  towelOther: "0xE8aCDEB154eb5a5b017a196aF72dd9388efeF18f",
  locker: "0x71B138382598fbC4b890d2D20A14f9DEdB1430e0",
  faucet: null,
  viemChain: makeViemChain({
    id: 421018,
    name: "Infinite Drive",
    nativeCurrency: MAINNET_NATIVE,
    rpcUrls: MAINNET_RPCS,
    explorerUrl: MAINNET_EXPLORER,
    explorerName: "Infinite Drive Scan",
  }),
  walletAddChainParams: walletParams({
    chainIdHex: "0x66c9a",
    chainName: "Infinite Drive",
    nativeCurrency: MAINNET_NATIVE,
    rpcUrls: MAINNET_RPCS,
    explorerUrl: MAINNET_EXPLORER,
  }),
};

const TESTNET_RPCS = ["https://evm-rpc-testnet.infinitedrive.xyz"] as const;
const TESTNET_EXPLORER = "https://testnet-scan.infinitedrive.xyz";
const TESTNET_NATIVE = { name: "TestImprobability", symbol: "TEST42", decimals: NATIVE_DECIMALS };

export const TESTNET: NetworkConfig = {
  id: "testnet",
  chainId: 421018001,
  chainIdHex: "0x19183991",
  chainName: "Infinite Drive Testnet",
  nativeCurrency: TESTNET_NATIVE,
  rpcUrls: TESTNET_RPCS,
  explorerUrl: TESTNET_EXPLORER,
  explorerName: "Infinite Drive Testnet Scan",
  factory: "0x8944AaDc2B88E1eE59Fc079d6E70b23c758494dA",
  router: "0xFE644AA3e5C9B3901822627A237F5e4C2d012690",
  token42: TOKEN_42_ADDRESS,
  usdt: null,
  // 同アドレスに code あり（2026-12-01 確認）。公式かどうかの同一性は未確認。
  towelOfficial: "0xD0f48123638BD243C3a0eE49D0D7BEb7404F9DE4",
  towelOther: null,
  locker: null,
  faucet: {
    url: "https://testnet-faucet.xenia88.xyz/",
    label: "コミュニティ faucet（非公式）",
    official: false,
    note: "コミュニティ運営です。公式ドキュメントには載っていません。100 TEST42 / ウォレット / 24h、署名のみ。利用は自己責任です。",
  },
  viemChain: makeViemChain({
    id: 421018001,
    name: "Infinite Drive Testnet",
    nativeCurrency: TESTNET_NATIVE,
    rpcUrls: TESTNET_RPCS,
    explorerUrl: TESTNET_EXPLORER,
    explorerName: "Infinite Drive Testnet Scan",
  }),
  walletAddChainParams: walletParams({
    chainIdHex: "0x19183991",
    chainName: "Infinite Drive Testnet",
    nativeCurrency: TESTNET_NATIVE,
    rpcUrls: TESTNET_RPCS,
    explorerUrl: TESTNET_EXPLORER,
  }),
};

export const NETWORKS: Record<NetworkId, NetworkConfig> = {
  mainnet: MAINNET,
  testnet: TESTNET,
};

let active: NetworkConfig = MAINNET;

export function isNetworkId(v: string): v is NetworkId {
  return v === "mainnet" || v === "testnet";
}

export function getActiveNetwork(): NetworkConfig {
  return active;
}

export function setActiveNetwork(id: NetworkId): NetworkConfig {
  active = NETWORKS[id];
  return active;
}

export function parseNetworkId(raw: string | null | undefined): NetworkId | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  return isNetworkId(v) ? v : null;
}

/** メインネット互換の定数（既存テスト・フォーク用）。実行時の切替には getActiveNetwork() を使う。 */
export const CHAIN_ID = MAINNET.chainId;
export const CHAIN_ID_HEX = MAINNET.chainIdHex;
export const RPC_URLS = MAINNET.rpcUrls;
export const EXPLORER_URL = MAINNET.explorerUrl;
export const FACTORY_ADDRESS = MAINNET.factory;
export const ROUTER_ADDRESS = MAINNET.router;
export const USDT_ADDRESS = MAINNET.usdt!;
export const TOWEL_ADDRESS = MAINNET.towelOfficial!;
export const TOWEL_OTHER_ADDRESS = MAINNET.towelOther!;
export const LOCKER_ADDRESS = MAINNET.locker!;
export const infiniteDrive = MAINNET.viemChain;
export const WALLET_ADD_CHAIN_PARAMS = MAINNET.walletAddChainParams;
export const HTTP_FETCH_OPTIONS = HTTP_FETCH;

export function explorerTx(hash: string, net: NetworkConfig = getActiveNetwork()): string {
  return `${net.explorerUrl}/tx/${hash}`;
}

export function explorerAddress(addr: string, net: NetworkConfig = getActiveNetwork()): string {
  return `${net.explorerUrl}/address/${addr}`;
}

export function isNative42(addr: string): boolean {
  return addr.toLowerCase() === TOKEN_42_ADDRESS.toLowerCase();
}

export function isOfficialTowel(addr: string, net: NetworkConfig = getActiveNetwork()): boolean {
  return !!net.towelOfficial && addr.toLowerCase() === net.towelOfficial.toLowerCase();
}

export function isOtherTowel(addr: string, net: NetworkConfig = getActiveNetwork()): boolean {
  return !!net.towelOther && addr.toLowerCase() === net.towelOther.toLowerCase();
}

export function towelKind(addr: string, net: NetworkConfig = getActiveNetwork()): "official" | "other" | null {
  if (isOfficialTowel(addr, net)) return "official";
  if (isOtherTowel(addr, net)) return "other";
  return null;
}

export function nativeSymbol(net: NetworkConfig = getActiveNetwork()): string {
  return net.nativeCurrency.symbol;
}
