import { describe, expect, it } from "vitest";
import { createPublicClient, http, type Address } from "viem";
import { factoryAbi, lockerAbi, routerAbi } from "../src/abi";
import {
  CHAIN_ID,
  FACTORY_ADDRESS,
  LOCKER_ADDRESS,
  ROUTER_ADDRESS,
  RPC_URLS,
  TOKEN_42_ADDRESS,
  infiniteDrive,
} from "../src/chain";
import { fetchAllPools, fetchLockedBatches, fetchWalletLps } from "../src/data";

const SAMPLE_WALLET = "0xe1794313faaAeD9C5e038DF778224b3d8EDa96ed" as Address;

const client = createPublicClient({
  chain: infiniteDrive,
  transport: http(RPC_URLS[0], { timeout: 30_000 }),
});

describe("ライブ RPC 読み取り（送信なし）", () => {
  it("chainId が 421018 である", async () => {
    expect(await client.getChainId()).toBe(CHAIN_ID);
  });

  it("Router.factory / WETH が既知アドレスと一致する", async () => {
    const factory = await client.readContract({
      address: ROUTER_ADDRESS,
      abi: routerAbi,
      functionName: "factory",
    });
    const weth = await client.readContract({
      address: ROUTER_ADDRESS,
      abi: routerAbi,
      functionName: "WETH",
    });
    expect((factory as string).toLowerCase()).toBe(FACTORY_ADDRESS.toLowerCase());
    expect((weth as string).toLowerCase()).toBe(TOKEN_42_ADDRESS.toLowerCase());
  });

  it("全ペアを列挙でき、既知の FISH/42 を含む", async () => {
    const length = await client.readContract({
      address: FACTORY_ADDRESS,
      abi: factoryAbi,
      functionName: "allPairsLength",
    });
    expect(length).toBeGreaterThan(0n);
    const { pools, blockNumber } = await fetchAllPools(client);
    expect(pools.length).toBe(Number(length));
    expect(blockNumber).toBeGreaterThan(0n);
    const fish42 = pools.find(
      (p) =>
        p.address.toLowerCase() === "0x46cce7b6b48e1627d7e3f69a68f425cba833dcc3",
    );
    expect(fish42).toBeTruthy();
    expect(fish42!.is42Pair).toBe(true);
    expect(pools.every((p) => p.token0Info.symbol.length > 0)).toBe(true);
    const towelPairs = pools.filter((p) => p.involvesOfficialTowel || p.involvesOtherTowel);
    expect(towelPairs.length).toBe(0);
  });

  it("既知ウォレットのロック中 LP を読める", async () => {
    const { pools } = await fetchAllPools(client);
    const locked = await fetchLockedBatches(client, pools, SAMPLE_WALLET);
    const wallet = await fetchWalletLps(client, pools, SAMPLE_WALLET);
    expect(Array.isArray(wallet)).toBe(true);
    expect(locked.length).toBeGreaterThan(0);
    const ids = await client.readContract({
      address: LOCKER_ADDRESS,
      abi: lockerAbi,
      functionName: "activeBatchIdsOf",
      args: [SAMPLE_WALLET],
    });
    expect(locked.length).toBe((ids as bigint[]).length);
    expect(locked.every((b) => b.amount > 0n)).toBe(true);
    expect(locked.every((b) => b.end >= b.start)).toBe(true);
    // 少なくとも 1 件は既知の FISH 系ペア
    expect(locked.some((b) => b.pool !== null)).toBe(true);
  });
});
