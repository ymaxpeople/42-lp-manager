/**
 * anvil で Infinite Drive をフォークし、既存 Router の addLiquidity / removeLiquidity を模擬する。
 * 実チェーンへは送信しない（HTTP は 127.0.0.1 の anvil のみ）。
 *
 * 注意: 実チェーンではネイティブ 42 と 0xEeee… の ERC-20 が同一残高に見えるが、
 * anvil はチェーン固有のフックを再現しないため 0xEeee.balanceOf は 0 になり、
 * addLiquidityETH（WETH.deposit）も revert する。そのためフォーク試験は
 * ERC-20/ERC-20 ペア（FISH/USDT）で行う。
 */
import { spawn } from "node:child_process";
import { createPublicClient, createWalletClient, http, type Address } from "viem";
import { erc20Abi, pairAbi, routerAbi } from "../src/abi";
import { CHAIN_ID, ROUTER_ADDRESS, RPC_URLS, infiniteDrive } from "../src/chain";
import { amountMin, optimalAddAmounts, shareOfReserve } from "../src/math";

const FORK_PORT = 8546;
const FORK_URL = `http://127.0.0.1:${FORK_PORT}`;
const FISH = "0x2c32120a12B754272d9E85C57F64b50cA2C43513" as Address;
const USDT = "0xC2684966e5c95B2bc636FB4a1f3Da9Ad23d94753" as Address;
const FISH_USDT = "0xc7A36397C1DD8c7bb9daa26C0639dFaA991d21A3" as Address;
/** フォーク時点で FISH と USDT の両方を持つ EOA（explorer holders）。 */
const ACTOR = "0x6622EDc2F0EA4A5d305634e21c8772782BDD49Bf" as Address;
const FORK_RPC = RPC_URLS[1] ?? RPC_URLS[0];

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForRpc(url: string, timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return;
    } catch {
      /* retry */
    }
    await sleep(250);
  }
  throw new Error("anvil が起動しませんでした");
}

async function main() {
  const pathEnv = process.env.PATH ?? "";
  if (!pathEnv.includes(".foundry/bin")) {
    process.env.PATH = `${process.env.HOME}/.foundry/bin:${pathEnv}`;
  }

  const anvil = spawn(
    process.env.ANVIL_BIN ?? "anvil",
    ["--fork-url", FORK_RPC, "--port", String(FORK_PORT), "--silent"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  anvil.stderr?.on("data", (d) => {
    stderr += d.toString();
  });
  const stop = () => {
    try {
      anvil.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  };
  process.on("exit", stop);

  try {
    await waitForRpc(FORK_URL);
    const transport = http(FORK_URL, { timeout: 60_000 });
    const publicClient = createPublicClient({ chain: infiniteDrive, transport });
    const chainId = await publicClient.getChainId();
    if (chainId !== CHAIN_ID) throw new Error(`予期しない chainId ${chainId}`);

    const rpc = (method: string, params: unknown[]) =>
      publicClient.request({ method: method as "eth_chainId", params } as never);

    await rpc("anvil_impersonateAccount", [ACTOR]);
    const nat = await publicClient.getBalance({ address: ACTOR });
    if (nat < 10n ** 16n) {
      await rpc("anvil_setBalance", [ACTOR, "0x" + (10n ** 18n).toString(16)]);
    }

    const wallet = createWalletClient({
      account: { address: ACTOR, type: "json-rpc" },
      chain: infiniteDrive,
      transport,
    });

    const [fishBal, usdtBal, token0, reserves, lpBefore] = await Promise.all([
      publicClient.readContract({ address: FISH, abi: erc20Abi, functionName: "balanceOf", args: [ACTOR] }) as Promise<bigint>,
      publicClient.readContract({ address: USDT, abi: erc20Abi, functionName: "balanceOf", args: [ACTOR] }) as Promise<bigint>,
      publicClient.readContract({ address: FISH_USDT, abi: pairAbi, functionName: "token0" }) as Promise<Address>,
      publicClient.readContract({ address: FISH_USDT, abi: pairAbi, functionName: "getReserves" }) as Promise<readonly [bigint, bigint, number]>,
      publicClient.readContract({ address: FISH_USDT, abi: pairAbi, functionName: "balanceOf", args: [ACTOR] }) as Promise<bigint>,
    ]);
    if (fishBal < 10n ** 15n || usdtBal < 10n ** 15n) {
      throw new Error(`試験アカウントの残高不足 FISH=${fishBal} USDT=${usdtBal}`);
    }

    const fishIs0 = token0.toLowerCase() === FISH.toLowerCase();
    const reserveFish = fishIs0 ? reserves[0] : reserves[1];
    const reserveUsdt = fishIs0 ? reserves[1] : reserves[0];
    const amountFish = fishBal / 4n;
    const desiredUsdt = (amountFish * reserveUsdt) / reserveFish;
    const amountUsdt = desiredUsdt <= usdtBal ? desiredUsdt : usdtBal / 4n;
    const { amountA, amountB } = optimalAddAmounts(
      fishIs0 ? amountFish : amountUsdt,
      fishIs0 ? amountUsdt : amountFish,
      reserves[0],
      reserves[1],
    );
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);

    for (const [token, amount] of [
      [FISH, fishIs0 ? amountA : amountB],
      [USDT, fishIs0 ? amountB : amountA],
    ] as const) {
      const h = await wallet.writeContract({
        account: ACTOR,
        chain: infiniteDrive,
        address: token,
        abi: erc20Abi,
        functionName: "approve",
        args: [ROUTER_ADDRESS, amount],
      });
      if ((await publicClient.waitForTransactionReceipt({ hash: h })).status !== "success") {
        throw new Error(`${token} の approve が失敗しました`);
      }
    }

    const addHash = await wallet.writeContract({
      account: ACTOR,
      chain: infiniteDrive,
      address: ROUTER_ADDRESS,
      abi: routerAbi,
      functionName: "addLiquidity",
      args: [
        FISH,
        USDT,
        fishIs0 ? amountA : amountB,
        fishIs0 ? amountB : amountA,
        amountMin(fishIs0 ? amountA : amountB, 50n),
        amountMin(fishIs0 ? amountB : amountA, 50n),
        ACTOR,
        deadline,
      ],
    });
    if ((await publicClient.waitForTransactionReceipt({ hash: addHash })).status !== "success") {
      throw new Error("addLiquidity が失敗しました");
    }

    const lpAfterAdd = (await publicClient.readContract({
      address: FISH_USDT,
      abi: pairAbi,
      functionName: "balanceOf",
      args: [ACTOR],
    })) as bigint;
    const minted = lpAfterAdd - lpBefore;
    if (minted <= 0n) throw new Error("LP が mint されませんでした");

    const approveLp = await wallet.writeContract({
      account: ACTOR,
      chain: infiniteDrive,
      address: FISH_USDT,
      abi: erc20Abi,
      functionName: "approve",
      args: [ROUTER_ADDRESS, minted],
    });
    if ((await publicClient.waitForTransactionReceipt({ hash: approveLp })).status !== "success") {
      throw new Error("LP approve が失敗しました");
    }

    const reserves2 = (await publicClient.readContract({
      address: FISH_USDT,
      abi: pairAbi,
      functionName: "getReserves",
    })) as unknown as readonly [bigint, bigint, number];
    const supply2 = (await publicClient.readContract({
      address: FISH_USDT,
      abi: pairAbi,
      functionName: "totalSupply",
    })) as bigint;
    const out0 = shareOfReserve(minted, supply2, reserves2[0]);
    const out1 = shareOfReserve(minted, supply2, reserves2[1]);

    const remHash = await wallet.writeContract({
      account: ACTOR,
      chain: infiniteDrive,
      address: ROUTER_ADDRESS,
      abi: routerAbi,
      functionName: "removeLiquidity",
      args: [FISH, USDT, minted, amountMin(fishIs0 ? out0 : out1, 50n), amountMin(fishIs0 ? out1 : out0, 50n), ACTOR, deadline],
    });
    if ((await publicClient.waitForTransactionReceipt({ hash: remHash })).status !== "success") {
      throw new Error("removeLiquidity が失敗しました");
    }

    const lpAfterRem = (await publicClient.readContract({
      address: FISH_USDT,
      abi: pairAbi,
      functionName: "balanceOf",
      args: [ACTOR],
    })) as bigint;

    console.log(
      JSON.stringify(
        {
          ok: true,
          fork: true,
          chainId,
          pair: "FISH/USDT",
          pairAddress: FISH_USDT,
          actor: ACTOR,
          note: "addLiquidityETH は anvil 上で 0xEeee deposit フックが無いため未実施。ERC-20 ペアで Router の追加・解除を確認。",
          addTx: addHash,
          removeTx: remHash,
          fishBefore: fishBal.toString(),
          usdtBefore: usdtBal.toString(),
          lpMinted: minted.toString(),
          lpAfterRemove: lpAfterRem.toString(),
          lpReturnedToStart: lpAfterRem === lpBefore,
        },
        null,
        2,
      ),
    );
    if (lpAfterRem !== lpBefore) {
      throw new Error(`解除後の LP が開始時と異なります: ${lpAfterRem} vs ${lpBefore}`);
    }
  } catch (err) {
    console.error("fork-sim 失敗:", err);
    if (stderr) console.error("anvil stderr:", stderr.slice(-3000));
    stop();
    process.exitCode = 1;
    return;
  } finally {
    stop();
  }
}

void main();
