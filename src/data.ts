import {
  decodeFunctionResult,
  encodeFunctionData,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { erc20Abi, factoryAbi, lockerAbi, pairAbi } from "./abi";
import {
  getActiveNetwork,
  isNative42,
  isOfficialTowel,
  isOtherTowel,
  nativeSymbol,
  type NetworkConfig,
} from "./chain";
import { batchEthCall } from "./rpc";
import { shareOfReserve } from "./math";

export type TokenInfo = {
  address: Address;
  symbol: string;
  name: string;
  decimals: number;
};

export type Pool = {
  index: number;
  address: Address;
  token0: Address;
  token1: Address;
  reserve0: bigint;
  reserve1: bigint;
  totalSupply: bigint;
  token0Info: TokenInfo;
  token1Info: TokenInfo;
  is42Pair: boolean;
  involvesOfficialTowel: boolean;
  involvesOtherTowel: boolean;
  thin: boolean;
};

export type WalletLp = {
  pool: Pool;
  balance: bigint;
  amount0: bigint;
  amount1: bigint;
};

export type LockedBatch = {
  id: bigint;
  owner: Address;
  token: Address;
  amount: bigint;
  start: bigint;
  end: bigint;
  duration: bigint;
  word2: bigint;
  word7: bigint;
  word8: bigint;
  unlocked: boolean;
  pool: Pool | null;
  amount0: bigint;
  amount1: bigint;
};

const ZERO = "0x0000000000000000000000000000000000000000";

function decodeAddr(data: Hex | null): Address | null {
  if (!data || data === "0x" || data.length < 66) return null;
  const a = ("0x" + data.slice(-40)) as Address;
  if (a.toLowerCase() === ZERO) return null;
  return a;
}

function decodeUint(data: Hex | null): bigint | null {
  if (!data || data === "0x") return null;
  try {
    return BigInt(data);
  } catch {
    return null;
  }
}

function decodeBytes32String(data: Hex): string | null {
  try {
    const hex = data.startsWith("0x") ? data.slice(2) : data;
    if (hex.length < 64) return null;
    const bytes: number[] = [];
    for (let i = 0; i < 64; i += 2) {
      const n = parseInt(hex.slice(i, i + 2), 16);
      if (!n) break;
      bytes.push(n);
    }
    if (bytes.length === 0) return null;
    return new TextDecoder().decode(new Uint8Array(bytes)) || null;
  } catch {
    return null;
  }
}

function decodeString(data: Hex | null): string | null {
  if (!data || data === "0x" || data.length < 2) return null;
  try {
    return decodeFunctionResult({ abi: erc20Abi, functionName: "symbol", data }) as string;
  } catch {
    return decodeBytes32String(data);
  }
}


const MAX_FACTORY_PAIRS = 5_000;
const PAIR_PROBE_BATCH = 16;

/** allPairs の連続した結果。null / 不正で打ち切る（allPairsLength が使えないときのフォールバック用）。 */
export function takeConsecutivePairs(decoded: (Address | null)[]): Address[] {
  const out: Address[] = [];
  for (const a of decoded) {
    if (!a) break;
    out.push(a);
  }
  return out;
}

async function listPairsByLength(
  client: PublicClient,
  factory: Address,
  length: number,
  blockNumber: bigint,
): Promise<Address[]> {
  const pairCalls = Array.from({ length }, (_, i) => ({
    to: factory,
    data: encodeFunctionData({ abi: factoryAbi, functionName: "allPairs", args: [BigInt(i)] }),
  }));
  const pairRaw = await batchEthCall(client, pairCalls, blockNumber);
  const pairAddrs = pairRaw.map((d, i) => {
    const a = decodeAddr(d);
    if (!a) throw new Error(`allPairs(${i}) の取得に失敗しました`);
    return a;
  });
  return pairAddrs;
}

/** allPairs(i) を成功が続く限り順に読む。revert や空応答で打ち切る。 */
export async function probeFactoryPairs(
  client: PublicClient,
  factory: Address,
  blockNumber?: bigint,
): Promise<Address[]> {
  const out: Address[] = [];
  for (let start = 0; start < MAX_FACTORY_PAIRS; start += PAIR_PROBE_BATCH) {
    const n = Math.min(PAIR_PROBE_BATCH, MAX_FACTORY_PAIRS - start);
    const calls = Array.from({ length: n }, (_, k) => ({
      to: factory,
      data: encodeFunctionData({ abi: factoryAbi, functionName: "allPairs", args: [BigInt(start + k)] }),
    }));
    const raw = await batchEthCall(client, calls, blockNumber);
    const chunk = takeConsecutivePairs(raw.map(decodeAddr));
    out.push(...chunk);
    if (chunk.length < n) break;
  }
  return out;
}

/**
 * Factory のペア一覧。allPairsLength が使えるときはそれを使い、
 * revert するチェーン（テストネットで確認）では allPairs(i) の順次プローブにフォールバックする。
 */
export async function listFactoryPairs(
  client: PublicClient,
  factory: Address,
  blockNumber: bigint,
): Promise<Address[]> {
  try {
    const lenData = await client.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: "allPairsLength",
      blockNumber,
    });
    const length = Number(lenData);
    if (!Number.isFinite(length) || length < 0) throw new Error("allPairsLength が不正です");
    return await listPairsByLength(client, factory, length, blockNumber);
  } catch {
    return probeFactoryPairs(client, factory, blockNumber);
  }
}

export async function fetchAllPools(client: PublicClient): Promise<{
  pools: Pool[];
  tokens: Map<string, TokenInfo>;
  blockNumber: bigint;
}> {
  const net = getActiveNetwork();
  const blockNumber = await client.getBlockNumber();
  const pairAddrs = await listFactoryPairs(client, net.factory, blockNumber);

  const fieldCalls = pairAddrs.flatMap((addr) => [
    { to: addr, data: encodeFunctionData({ abi: pairAbi, functionName: "token0" }) },
    { to: addr, data: encodeFunctionData({ abi: pairAbi, functionName: "token1" }) },
    { to: addr, data: encodeFunctionData({ abi: pairAbi, functionName: "getReserves" }) },
    { to: addr, data: encodeFunctionData({ abi: pairAbi, functionName: "totalSupply" }) },
  ]);
  const fieldRaw = await batchEthCall(client, fieldCalls, blockNumber);

  type RawPair = {
    index: number;
    address: Address;
    token0: Address;
    token1: Address;
    reserve0: bigint;
    reserve1: bigint;
    totalSupply: bigint;
  };
  const rawPairs: RawPair[] = [];
  for (let i = 0; i < pairAddrs.length; i++) {
    const base = i * 4;
    const token0 = decodeAddr(fieldRaw[base]);
    const token1 = decodeAddr(fieldRaw[base + 1]);
    const reservesData = fieldRaw[base + 2];
    const supply = decodeUint(fieldRaw[base + 3]);
    if (!token0 || !token1 || !reservesData || supply === null) {
      throw new Error(`ペア ${pairAddrs[i]} の読み取りに失敗しました`);
    }
    const decoded = decodeFunctionResult({
      abi: pairAbi,
      functionName: "getReserves",
      data: reservesData,
    }) as unknown as readonly [bigint, bigint, number];
    rawPairs.push({
      index: i,
      address: pairAddrs[i],
      token0,
      token1,
      reserve0: decoded[0],
      reserve1: decoded[1],
      totalSupply: supply,
    });
  }

  const unique = new Map<string, Address>();
  for (const p of rawPairs) {
    unique.set(p.token0.toLowerCase(), p.token0);
    unique.set(p.token1.toLowerCase(), p.token1);
  }
  // ネットワークに存在する既知トークンはペアに無くてもメタデータを取る
  if (net.towelOfficial) unique.set(net.towelOfficial.toLowerCase(), net.towelOfficial);
  if (net.towelOther) unique.set(net.towelOther.toLowerCase(), net.towelOther);
  unique.set(net.token42.toLowerCase(), net.token42);

  const tokenAddrs = [...unique.values()];
  const tokenCalls = tokenAddrs.flatMap((addr) => [
    { to: addr, data: encodeFunctionData({ abi: erc20Abi, functionName: "symbol" }) },
    { to: addr, data: encodeFunctionData({ abi: erc20Abi, functionName: "name" }) },
    { to: addr, data: encodeFunctionData({ abi: erc20Abi, functionName: "decimals" }) },
  ]);
  const tokenRaw = await batchEthCall(client, tokenCalls, blockNumber);
  const tokens = new Map<string, TokenInfo>();
  for (let i = 0; i < tokenAddrs.length; i++) {
    const addr = tokenAddrs[i];
    const symbol = decodeString(tokenRaw[i * 3]) ?? shortSym(addr);
    const name = decodeString(tokenRaw[i * 3 + 1]) ?? symbol;
    const dec = decodeUint(tokenRaw[i * 3 + 2]);
    const decimals = dec !== null ? Number(dec) : 18;
    tokens.set(addr.toLowerCase(), { address: addr, symbol, name, decimals });
  }

  const pools: Pool[] = rawPairs.map((p) => {
    const token0Info = tokens.get(p.token0.toLowerCase())!;
    const token1Info = tokens.get(p.token1.toLowerCase())!;
    const is42Pair = isNative42(p.token0) || isNative42(p.token1);
    const involvesOfficialTowel = isOfficialTowel(p.token0) || isOfficialTowel(p.token1);
    const involvesOtherTowel = isOtherTowel(p.token0) || isOtherTowel(p.token1);
    const thin = p.totalSupply < 10n ** 15n; // 0.001 LP (18 decimals)
    return { ...p, token0Info, token1Info, is42Pair, involvesOfficialTowel, involvesOtherTowel, thin };
  });

  return { pools, tokens, blockNumber };
}

function shortSym(addr: string): string {
  return addr.slice(0, 6);
}

export function displaySymbol(token: TokenInfo, net: NetworkConfig = getActiveNetwork()): string {
  if (isNative42(token.address)) return nativeSymbol(net);
  if (isOfficialTowel(token.address, net)) return "TOWEL";
  if (isOtherTowel(token.address, net)) return "TOWEL（別トークン）";
  return token.symbol;
}

export function pairLabel(pool: Pool): string {
  return `${displaySymbol(pool.token0Info)} / ${displaySymbol(pool.token1Info)}`;
}

export async function fetchWalletLps(
  client: PublicClient,
  pools: Pool[],
  owner: Address,
  blockNumber?: bigint,
): Promise<WalletLp[]> {
  const calls = pools.map((p) => ({
    to: p.address,
    data: encodeFunctionData({ abi: pairAbi, functionName: "balanceOf", args: [owner] }),
  }));
  const raw = await batchEthCall(client, calls, blockNumber);
  const out: WalletLp[] = [];
  for (let i = 0; i < pools.length; i++) {
    const balance = decodeUint(raw[i]) ?? 0n;
    if (balance === 0n) continue;
    const pool = pools[i];
    out.push({
      pool,
      balance,
      amount0: shareOfReserve(balance, pool.totalSupply, pool.reserve0),
      amount1: shareOfReserve(balance, pool.totalSupply, pool.reserve1),
    });
  }
  return out;
}

export async function fetchLockedBatches(
  client: PublicClient,
  pools: Pool[],
  owner: Address,
  blockNumber?: bigint,
): Promise<LockedBatch[]> {
  const locker = getActiveNetwork().locker;
  if (!locker) return [];
  const ids = (await client.readContract({
    address: locker,
    abi: lockerAbi,
    functionName: "activeBatchIdsOf",
    args: [owner],
    ...(blockNumber !== undefined ? { blockNumber } : {}),
  })) as readonly bigint[];

  if (ids.length === 0) return [];
  const calls = ids.map((id) => ({
    to: locker,
    data: encodeFunctionData({ abi: lockerAbi, functionName: "getBatch", args: [id] }),
  }));
  const raw = await batchEthCall(client, calls, blockNumber);
  const poolByAddr = new Map(pools.map((p) => [p.address.toLowerCase(), p]));
  const now = BigInt(Math.floor(Date.now() / 1000));
  const out: LockedBatch[] = [];

  for (let i = 0; i < ids.length; i++) {
    const data = raw[i];
    if (!data || data === "0x") continue;
    let decoded: readonly [Address, Address, bigint, bigint, bigint, bigint, bigint, bigint, bigint];
    try {
      decoded = decodeFunctionResult({
        abi: lockerAbi,
        functionName: "getBatch",
        data,
      }) as typeof decoded;
    } catch {
      continue;
    }
    const [batchOwner, token, word2, amount, start, end, duration, word7, word8] = decoded;
    const pool = poolByAddr.get(token.toLowerCase()) ?? null;
    const amount0 = pool ? shareOfReserve(amount, pool.totalSupply, pool.reserve0) : 0n;
    const amount1 = pool ? shareOfReserve(amount, pool.totalSupply, pool.reserve1) : 0n;
    out.push({
      id: ids[i],
      owner: batchOwner,
      token,
      amount,
      start,
      end,
      duration,
      word2,
      word7,
      word8,
      unlocked: end <= now,
      pool,
      amount0,
      amount1,
    });
  }
  return out;
}

export async function fetchBalances(
  client: PublicClient,
  tokens: Address[],
  owner: Address,
  blockNumber?: bigint,
): Promise<{ native: bigint; erc20: Map<string, bigint> }> {
  const native = await client.getBalance({ address: owner, blockNumber });
  const unique = [...new Set(tokens.map((t) => t.toLowerCase()))] as Address[];
  const calls = unique.map((to) => ({
    to,
    data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [owner] }),
  }));
  const raw = await batchEthCall(client, calls, blockNumber);
  const erc20 = new Map<string, bigint>();
  for (let i = 0; i < unique.length; i++) {
    erc20.set(unique[i], decodeUint(raw[i]) ?? 0n);
  }
  return { native, erc20 };
}

/** 42 はネイティブと ERC-20 表現が同一残高に見えるため、表示・投入は native 側だけを使う。 */
export function spendable42(native: bigint, _erc20Of42: bigint | undefined): bigint {
  return native;
}

export function findPool(pools: Pool[], a: Address, b: Address): Pool | undefined {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return pools.find((p) => {
    const t0 = p.token0.toLowerCase();
    const t1 = p.token1.toLowerCase();
    return (t0 === x && t1 === y) || (t0 === y && t1 === x);
  });
}
