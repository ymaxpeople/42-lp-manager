import {
  encodeFunctionData,
  hexToSignature,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { erc20Abi, pairAbi, routerAbi } from "./abi";
import {
  GAS_LIMIT_HEADROOM,
  LP_NAME,
  MIN_GAS_RESERVE_WEI,
  getActiveNetwork,
  isNative42,
} from "./chain";
import type { Pool } from "./data";
import { amountMin, gasReserveWei, optimalAddAmounts, shareOfReserve } from "./math";

function routerAddr() {
  return getActiveNetwork().router;
}

export type AddPlan = {
  pool: Pool;
  token: Address | null; // addLiquidityETH のとき相手トークン
  useEth: boolean;
  amountA: bigint; // token0 側（useEth のときはトークンまたは 42 を後で振り分け）
  amountB: bigint;
  amountToken: bigint;
  amountEth: bigint;
  amountAMin: bigint;
  amountBMin: bigint;
  amountTokenMin: bigint;
  amountEthMin: bigint;
  deadline: bigint;
  approvals: { token: Address; symbol: string; needed: bigint; current: bigint }[];
};

export type RemovePlan = {
  pool: Pool;
  useEth: boolean;
  liquidity: bigint;
  amount0: bigint;
  amount1: bigint;
  amount0Min: bigint;
  amount1Min: bigint;
  amountToken: bigint;
  amountEth: bigint;
  amountTokenMin: bigint;
  amountEthMin: bigint;
  deadline: bigint;
  lpAllowance: bigint;
  token: Address | null;
};

export function planAdd(opts: {
  pool: Pool;
  amount0Desired: bigint;
  amount1Desired: bigint;
  slippageBps: bigint;
  deadline: bigint;
  allowances: Map<string, bigint>;
  nativeBalance: bigint;
  gasPrice: bigint;
}): AddPlan {
  const { pool, slippageBps, deadline } = opts;
  const { amountA, amountB } = optimalAddAmounts(
    opts.amount0Desired,
    opts.amount1Desired,
    pool.reserve0,
    pool.reserve1,
  );
  const useEth = pool.is42Pair;
  const approvals: AddPlan["approvals"] = [];

  if (useEth) {
    const tokenIs0 = !isNative42(pool.token0);
    const amountToken = tokenIs0 ? amountA : amountB;
    let amountEth = tokenIs0 ? amountB : amountA;
    const reserve = gasReserveWei(opts.gasPrice, GAS_LIMIT_HEADROOM, MIN_GAS_RESERVE_WEI);
    if (opts.nativeBalance <= reserve) {
      throw new Error("42 の残高がガス分を残すと不足しています。");
    }
    const spendable = opts.nativeBalance - reserve;
    if (amountEth > spendable) {
      // 42 をガス残量までに抑え、もう片側を比で再計算
      if (tokenIs0) {
        const rec = optimalAddAmounts(amountToken, spendable, pool.reserve0, pool.reserve1);
        return finishEthPlan(pool, rec.amountA, rec.amountB, tokenIs0, slippageBps, deadline, opts.allowances);
      }
      const rec = optimalAddAmounts(spendable, amountToken, pool.reserve0, pool.reserve1);
      return finishEthPlan(pool, rec.amountA, rec.amountB, tokenIs0, slippageBps, deadline, opts.allowances);
    }
    return finishEthPlan(pool, amountA, amountB, tokenIs0, slippageBps, deadline, opts.allowances);
  }

  for (const [token, symbol, needed] of [
    [pool.token0, pool.token0Info.symbol, amountA],
    [pool.token1, pool.token1Info.symbol, amountB],
  ] as const) {
    const current = opts.allowances.get(token.toLowerCase()) ?? 0n;
    approvals.push({ token, symbol, needed, current });
  }
  return {
    pool,
    token: null,
    useEth: false,
    amountA,
    amountB,
    amountToken: 0n,
    amountEth: 0n,
    amountAMin: amountMin(amountA, slippageBps),
    amountBMin: amountMin(amountB, slippageBps),
    amountTokenMin: 0n,
    amountEthMin: 0n,
    deadline,
    approvals,
  };
}

function finishEthPlan(
  pool: Pool,
  amountA: bigint,
  amountB: bigint,
  tokenIs0: boolean,
  slippageBps: bigint,
  deadline: bigint,
  allowances: Map<string, bigint>,
): AddPlan {
  const amountToken = tokenIs0 ? amountA : amountB;
  const amountEth = tokenIs0 ? amountB : amountA;
  const token = tokenIs0 ? pool.token0 : pool.token1;
  const symbol = tokenIs0 ? pool.token0Info.symbol : pool.token1Info.symbol;
  const current = allowances.get(token.toLowerCase()) ?? 0n;
  return {
    pool,
    token,
    useEth: true,
    amountA,
    amountB,
    amountToken,
    amountEth,
    amountAMin: amountMin(amountA, slippageBps),
    amountBMin: amountMin(amountB, slippageBps),
    amountTokenMin: amountMin(amountToken, slippageBps),
    amountEthMin: amountMin(amountEth, slippageBps),
    deadline,
    approvals: [{ token, symbol, needed: amountToken, current }],
  };
}

export function planRemove(opts: {
  pool: Pool;
  liquidity: bigint;
  slippageBps: bigint;
  deadline: bigint;
  lpAllowance: bigint;
}): RemovePlan {
  const { pool, liquidity, slippageBps, deadline, lpAllowance } = opts;
  const amount0 = shareOfReserve(liquidity, pool.totalSupply, pool.reserve0);
  const amount1 = shareOfReserve(liquidity, pool.totalSupply, pool.reserve1);
  const useEth = pool.is42Pair;
  const tokenIs0 = useEth && !isNative42(pool.token0);
  const amountToken = useEth ? (tokenIs0 ? amount0 : amount1) : 0n;
  const amountEth = useEth ? (tokenIs0 ? amount1 : amount0) : 0n;
  return {
    pool,
    useEth,
    liquidity,
    amount0,
    amount1,
    amount0Min: amountMin(amount0, slippageBps),
    amount1Min: amountMin(amount1, slippageBps),
    amountToken,
    amountEth,
    amountTokenMin: amountMin(amountToken, slippageBps),
    amountEthMin: amountMin(amountEth, slippageBps),
    deadline,
    lpAllowance,
    token: useEth ? (tokenIs0 ? pool.token0 : pool.token1) : null,
  };
}

export async function readAllowance(
  client: PublicClient,
  token: Address,
  owner: Address,
  spender: Address = routerAddr(),
): Promise<bigint> {
  return client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "allowance",
    args: [owner, spender],
  }) as Promise<bigint>;
}

function signerAccount(wallet: WalletClient, account: Address) {
  const current = wallet.account;
  if (current) {
    const addr = (current.address ?? current) as Address;
    if (String(addr).toLowerCase() !== account.toLowerCase()) {
      throw new Error("wallet.account と指定アドレスが一致しません");
    }
    return current;
  }
  return account;
}

export async function sendApprove(
  wallet: WalletClient,
  token: Address,
  amount: bigint,
  account: Address,
): Promise<Hash> {
  return wallet.writeContract({
    account: signerAccount(wallet, account),
    chain: wallet.chain,
    address: token,
    abi: erc20Abi,
    functionName: "approve",
    args: [routerAddr(), amount],
  });
}

export async function sendAdd(
  wallet: WalletClient,
  plan: AddPlan,
  account: Address,
): Promise<Hash> {
  if (plan.useEth && plan.token) {
    return wallet.writeContract({
      account: signerAccount(wallet, account),
      chain: wallet.chain,
      address: routerAddr(),
      abi: routerAbi,
      functionName: "addLiquidityETH",
      args: [plan.token, plan.amountToken, plan.amountTokenMin, plan.amountEthMin, account, plan.deadline],
      value: plan.amountEth,
    });
  }
  return wallet.writeContract({
    account: signerAccount(wallet, account),
    chain: wallet.chain,
    address: routerAddr(),
    abi: routerAbi,
    functionName: "addLiquidity",
    args: [
      plan.pool.token0,
      plan.pool.token1,
      plan.amountA,
      plan.amountB,
      plan.amountAMin,
      plan.amountBMin,
      account,
      plan.deadline,
    ],
  });
}

export async function trySignLpPermit(
  wallet: WalletClient,
  client: PublicClient,
  pool: Pool,
  owner: Address,
  value: bigint,
  deadline: bigint,
): Promise<{ v: number; r: Hex; s: Hex } | null> {
  try {
    const nonce = (await client.readContract({
      address: pool.address,
      abi: pairAbi,
      functionName: "nonces",
      args: [owner],
    })) as bigint;
    const signature = await wallet.signTypedData({
      account: signerAccount(wallet, owner),
      domain: {
        name: LP_NAME,
        version: "1",
        chainId: getActiveNetwork().chainId,
        verifyingContract: pool.address,
      },
      types: {
        // UniswapV2ERC20: keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)")
        // nonce が deadline より先。順序を逆にすると INVALID_SIGNATURE になる。
        Permit: [
          { name: "owner", type: "address" },
          { name: "spender", type: "address" },
          { name: "value", type: "uint256" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint256" },
        ],
      },
      primaryType: "Permit",
      message: {
        owner,
        spender: routerAddr(),
        value,
        deadline,
        nonce,
      },
    });
    const { v, r, s } = hexToSignature(signature);
    return { v: Number(v), r, s };
  } catch {
    return null;
  }
}

export async function sendRemove(
  wallet: WalletClient,
  plan: RemovePlan,
  account: Address,
  permit: { v: number; r: Hex; s: Hex } | null,
): Promise<Hash> {
  if (plan.useEth && plan.token) {
    if (permit) {
      return wallet.writeContract({
        account: signerAccount(wallet, account),
        chain: wallet.chain,
        address: routerAddr(),
        abi: routerAbi,
        functionName: "removeLiquidityETHWithPermit",
        args: [
          plan.token,
          plan.liquidity,
          plan.amountTokenMin,
          plan.amountEthMin,
          account,
          plan.deadline,
          false,
          permit.v,
          permit.r,
          permit.s,
        ],
      });
    }
    return wallet.writeContract({
      account: signerAccount(wallet, account),
      chain: wallet.chain,
      address: routerAddr(),
      abi: routerAbi,
      functionName: "removeLiquidityETH",
      args: [plan.token, plan.liquidity, plan.amountTokenMin, plan.amountEthMin, account, plan.deadline],
    });
  }
  if (permit) {
    return wallet.writeContract({
      account: signerAccount(wallet, account),
      chain: wallet.chain,
      address: routerAddr(),
      abi: routerAbi,
      functionName: "removeLiquidityWithPermit",
      args: [
        plan.pool.token0,
        plan.pool.token1,
        plan.liquidity,
        plan.amount0Min,
        plan.amount1Min,
        account,
        plan.deadline,
        false,
        permit.v,
        permit.r,
        permit.s,
      ],
    });
  }
  return wallet.writeContract({
    account: signerAccount(wallet, account),
    chain: wallet.chain,
    address: routerAddr(),
    abi: routerAbi,
    functionName: "removeLiquidity",
    args: [
      plan.pool.token0,
      plan.pool.token1,
      plan.liquidity,
      plan.amount0Min,
      plan.amount1Min,
      account,
      plan.deadline,
    ],
  });
}

export function approveCalldata(amount: bigint): Hex {
  return encodeFunctionData({
    abi: erc20Abi,
    functionName: "approve",
    args: [routerAddr(), amount],
  });
}
