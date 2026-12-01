import { describe, expect, it } from "vitest";
import type { Address } from "viem";
import {
  MAINNET,
  TESTNET,
  TOKEN_42_ADDRESS,
  isNetworkId,
  parseNetworkId,
  setActiveNetwork,
  getActiveNetwork,
} from "../src/chain";
import { takeConsecutivePairs } from "../src/data";

describe("ネットワーク設定", () => {
  it("メインネットの既知アドレスと chainId を保つ", () => {
    expect(MAINNET.chainId).toBe(421018);
    expect(MAINNET.factory.toLowerCase()).toBe("0x3157c6aca800d507af95ab1466adba3a6f11ee1a");
    expect(MAINNET.router.toLowerCase()).toBe("0xbf07dfe35746894bae373f63f4bf2379f9bafec0");
    expect(MAINNET.usdt).toBeTruthy();
    expect(MAINNET.locker).toBeTruthy();
    expect(MAINNET.nativeCurrency.symbol).toBe("42");
    expect(MAINNET.token42.toLowerCase()).toBe(TOKEN_42_ADDRESS.toLowerCase());
  });

  it("テストネットの chainId・Factory・Router・WETH を持つ", () => {
    expect(TESTNET.chainId).toBe(421018001);
    expect(TESTNET.chainIdHex).toBe("0x19183991");
    expect(TESTNET.factory.toLowerCase()).toBe("0x8944aadc2b88e1ee59fc079d6e70b23c758494da");
    expect(TESTNET.router.toLowerCase()).toBe("0xfe644aa3e5c9b3901822627a237f5e4c2d012690");
    expect(TESTNET.token42.toLowerCase()).toBe(TOKEN_42_ADDRESS.toLowerCase());
    expect(TESTNET.usdt).toBeNull();
    expect(TESTNET.locker).toBeNull();
    expect(TESTNET.nativeCurrency.symbol).toBe("TEST42");
    expect(TESTNET.faucet?.official).toBe(false);
    expect(TESTNET.faucet?.url).toContain("testnet-faucet.xenia88.xyz");
  });

  it("parseNetworkId が正しい", () => {
    expect(isNetworkId("mainnet")).toBe(true);
    expect(parseNetworkId("testnet")).toBe("testnet");
    expect(parseNetworkId("TESTNET")).toBe("testnet");
    expect(parseNetworkId("other")).toBeNull();
    expect(parseNetworkId(null)).toBeNull();
  });

  it("setActiveNetwork で切替できる（テスト後は mainnet に戻す）", () => {
    const prev = getActiveNetwork().id;
    expect(setActiveNetwork("testnet").id).toBe("testnet");
    expect(getActiveNetwork().chainId).toBe(421018001);
    setActiveNetwork(prev);
    expect(getActiveNetwork().id).toBe(prev);
  });
});

describe("takeConsecutivePairs", () => {
  const a = "0x1111111111111111111111111111111111111111" as Address;
  const b = "0x2222222222222222222222222222222222222222" as Address;
  it("先頭から連続するアドレスだけを返す", () => {
    expect(takeConsecutivePairs([a, b, null, a])).toEqual([a, b]);
    expect(takeConsecutivePairs([null, a])).toEqual([]);
    expect(takeConsecutivePairs([a, b])).toEqual([a, b]);
  });
});
