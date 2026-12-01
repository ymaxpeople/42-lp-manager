import { afterEach, describe, expect, it } from "vitest";
import { createPublicClient, http, type Address } from "viem";
import { factoryAbi, routerAbi } from "../src/abi";
import {
  HTTP_FETCH_OPTIONS,
  TESTNET,
  TOKEN_42_ADDRESS,
  getActiveNetwork,
  setActiveNetwork,
} from "../src/chain";
import { fetchAllPools, fetchLockedBatches, listFactoryPairs } from "../src/data";

const client = createPublicClient({
  chain: TESTNET.viemChain,
  transport: http(TESTNET.rpcUrls[0], { timeout: 30_000, fetchOptions: HTTP_FETCH_OPTIONS }),
});

describe("テストネット ライブ RPC 読み取り（送信なし）", () => {
  afterEach(() => {
    setActiveNetwork("mainnet");
  });

  it("chainId が 421018001 である", async () => {
    expect(await client.getChainId()).toBe(TESTNET.chainId);
  });

  it("Router.factory / WETH が既知のテストネットアドレスと一致する", async () => {
    const factory = await client.readContract({
      address: TESTNET.router,
      abi: routerAbi,
      functionName: "factory",
    });
    const weth = await client.readContract({
      address: TESTNET.router,
      abi: routerAbi,
      functionName: "WETH",
    });
    expect((factory as string).toLowerCase()).toBe(TESTNET.factory.toLowerCase());
    expect((weth as string).toLowerCase()).toBe(TOKEN_42_ADDRESS.toLowerCase());
  });

  it("allPairsLength が revert してもペアを列挙できる", async () => {
    setActiveNetwork("testnet");
    expect(getActiveNetwork().id).toBe("testnet");
    const block = await client.getBlockNumber();
    // 調査時は allPairsLength が revert することがあった。今は 6 を返す場合もある。
    // どちらの場合でも listFactoryPairs のフォールバック付き列挙が使えること。
    let lengthOk: bigint | "revert" = "revert";
    try {
      lengthOk = (await client.readContract({
        address: TESTNET.factory,
        abi: factoryAbi,
        functionName: "allPairsLength",
        blockNumber: block,
      })) as bigint;
    } catch {
      lengthOk = "revert";
    }
    const pairs = await listFactoryPairs(client, TESTNET.factory, block);
    expect(pairs.length).toBeGreaterThanOrEqual(6);
    if (lengthOk !== "revert") expect(pairs.length).toBe(Number(lengthOk));
    const { pools, blockNumber } = await fetchAllPools(client);
    expect(blockNumber).toBeGreaterThan(0n);
    expect(pools.length).toBe(pairs.length);
    expect(pools.every((p) => p.token0Info.symbol.length > 0)).toBe(true);
    const foxxey = pools.find(
      (p) =>
        p.address.toLowerCase() === "0x97e51c01b17a3c12c2db55caa3d723d872603182",
    );
    expect(foxxey).toBeTruthy();
    expect(foxxey!.is42Pair).toBe(true);
  });

  it("ロッカーは未対応として空配列を返す", async () => {
    setActiveNetwork("testnet");
    expect(TESTNET.locker).toBeNull();
    const { pools } = await fetchAllPools(client);
    const locked = await fetchLockedBatches(
      client,
      pools,
      "0xe1794313faaAeD9C5e038DF778224b3d8EDa96ed" as Address,
    );
    expect(locked).toEqual([]);
  });
});
