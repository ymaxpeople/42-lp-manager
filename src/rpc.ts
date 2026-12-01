import {
  createPublicClient,
  fallback,
  http,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { infiniteDrive, RPC_URLS } from "./chain";

export function createReadonlyClient(): PublicClient {
  return createPublicClient({
    chain: infiniteDrive,
    transport: fallback(
      RPC_URLS.map((url) =>
        http(url, {
          batch: { batchSize: 32, wait: 20 },
          timeout: 30_000,
          retryCount: 2,
        }),
      ),
      { rank: false },
    ),
  });
}

export type CallRequest = { to: Address; data: Hex };

/**
 * Multicall3 が無い前提で、JSON-RPC のバッチ eth_call を使う。
 * 失敗した呼び出しは null を返す（全体は止めない）。
 */
export async function batchEthCall(
  client: PublicClient,
  calls: CallRequest[],
  blockNumber?: bigint,
): Promise<(Hex | null)[]> {
  if (calls.length === 0) return [];
  const chunkSize = 32;
  const out: (Hex | null)[] = [];
  for (let i = 0; i < calls.length; i += chunkSize) {
    const chunk = calls.slice(i, i + chunkSize);
    const results = await Promise.all(
      chunk.map(async (c) => {
        try {
          const { data } = await client.call({
            to: c.to,
            data: c.data,
            ...(blockNumber !== undefined ? { blockNumber } : {}),
          });
          return (data as Hex | undefined) ?? "0x";
        } catch {
          return null;
        }
      }),
    );
    out.push(...results);
  }
  return out;
}
