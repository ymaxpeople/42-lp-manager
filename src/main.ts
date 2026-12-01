import "./style.css";
import type { Address, Hash, PublicClient, WalletClient } from "viem";
import {
  DEFAULT_DEADLINE_MINUTES,
  DEFAULT_SLIPPAGE_BPS,
  MIN_GAS_RESERVE_WEI,
  NETWORK_STORAGE_KEY,
  explorerTx,
  getActiveNetwork,
  isNative42,
  nativeSymbol,
  parseNetworkId,
  setActiveNetwork,
  type NetworkId,
} from "./chain";
import {
  displaySymbol,
  fetchAllPools,
  fetchBalances,
  fetchLockedBatches,
  fetchWalletLps,
  findPool,
  pairLabel,
  spendable42,
  type LockedBatch,
  type Pool,
  type TokenInfo,
  type WalletLp,
} from "./data";
import { escapeHtml, formatJst, formatSharePct, formatToken, shortAddr } from "./format";
import {
  capSpendable,
  deadlineUnix,
  formatUnits,
  lpAmountFromBps,
  parseSlippageBps,
  parseUnits,
  quote,
} from "./math";
import { createReadonlyClient } from "./rpc";
import {
  planAdd,
  planRemove,
  readAllowance,
  sendAdd,
  sendApprove,
  sendRemove,
  trySignLpPermit,
  type AddPlan,
  type RemovePlan,
} from "./txs";
import {
  addrChip,
  avatarHtml,
  copyText,
  pairIconsHtml,
  searchIcon,
  toast,
} from "./ui";
import { buildUsdPrices, estimateTvlUsd, formatUsdEstimate } from "./tvl";
import {
  connectWallet,
  currentChainId,
  ensureChain,
  walletClientFor,
  watchWallet,
  type EthereumProvider,
} from "./wallet";

type Tab = "mine" | "pools" | "add" | "remove" | "info";

type ConfirmState =
  | { kind: "approve"; token: Address; symbol: string; amount: bigint; next: "add" | "remove" }
  | { kind: "add"; plan: AddPlan }
  | { kind: "remove"; plan: RemovePlan };

const state = {
  tab: "pools" as Tab,
  client: null as PublicClient | null,
  pools: [] as Pool[],
  tokens: new Map<string, TokenInfo>(),
  blockNumber: null as bigint | null,
  loadedAt: "",
  loading: false,
  error: "",
  status: "",
  txHash: null as Hash | null,
  address: null as Address | null,
  inspect: null as Address | null,
  wallet: null as WalletClient | null,
  provider: null as EthereumProvider | null,
  chainOk: false,
  walletLps: [] as WalletLp[],
  locked: [] as LockedBatch[],
  native: 0n,
  erc20: new Map<string, bigint>(),
  poolQuery: "",
  poolSort: "liq42" as "liq42" | "tvl" | "symbol" | "supply" | "index",
  showThin: false,
  addPool: "",
  add0: "",
  add1: "",
  lastEdited: 0 as 0 | 1,
  slippage: (DEFAULT_SLIPPAGE_BPS / 100).toFixed(1),
  deadlineMin: String(DEFAULT_DEADLINE_MINUTES),
  removePool: "",
  removeBps: 10000,
  confirm: null as ConfirmState | null,
  inspectInput: "",
  usdPrices: new Map<string, number>(),
  usdPer42: null as number | null,
  addNeedsApprove: [] as { token: Address; symbol: string; needed: bigint; current: bigint }[],
  addAllowanceBusy: false,
};


function initNetworkFromEnv() {
  let id: NetworkId | null = null;
  try {
    const q = new URLSearchParams(window.location.search).get("network");
    id = parseNetworkId(q);
  } catch {
    /* ignore */
  }
  if (!id) {
    try {
      id = parseNetworkId(window.localStorage.getItem(NETWORK_STORAGE_KEY));
    } catch {
      /* ignore */
    }
  }
  if (id) setActiveNetwork(id);
}

initNetworkFromEnv();

function client(): PublicClient {
  if (!state.client) state.client = createReadonlyClient();
  return state.client;
}

function appRoot(): HTMLElement {
  const el = document.getElementById("app");
  if (!el) throw new Error("#app がありません");
  return el;
}

function setError(msg: string) {
  state.error = msg;
  state.status = "";
  render();
  if (msg) toast(msg, "err");
}

function setStatus(msg: string, alsoToast = false) {
  state.status = msg;
  state.error = "";
  render();
  if (alsoToast && msg) toast(msg, "ok");
}

function formatErr(err: unknown): string {
  if (!err) return "不明なエラー";
  if (typeof err === "string") return err;
  const e = err as { shortMessage?: string; message?: string; details?: string };
  return e.shortMessage || e.message || String(err);
}

function refreshPrices() {
  const net = getActiveNetwork();
  if (!net.usdt) {
    state.usdPrices = new Map();
    state.usdPer42 = null;
    return;
  }
  const { prices, usdPer42 } = buildUsdPrices(state.pools, net.usdt, net.token42);
  state.usdPrices = prices;
  state.usdPer42 = usdPer42;
}

function poolTvl(p: Pool): number | null {
  return estimateTvlUsd(p, state.usdPrices);
}

async function loadPools() {
  state.loading = true;
  state.error = "";
  state.status = "プールを読み込んでいます…";
  render();
  try {
    const { pools, tokens, blockNumber } = await fetchAllPools(client());
    state.pools = pools;
    state.tokens = tokens;
    state.blockNumber = blockNumber;
    state.loadedAt = formatJst(Math.floor(Date.now() / 1000));
    refreshPrices();
    state.status = `${pools.length} 件のペアを取得しました（ブロック ${blockNumber.toString()}）。`;
    if (!state.addPool) {
      const preferred =
        pools.find((p) => pairLabel(p) === "FISH / 42") ??
        pools.find((p) => p.is42Pair && !p.thin) ??
        pools.find((p) => !p.thin);
      if (preferred) state.addPool = preferred.address;
    }
  } catch (err) {
    state.error = `プールの取得に失敗しました: ${formatErr(err)}`;
    state.status = "";
    toast(state.error, "err");
  } finally {
    state.loading = false;
    render();
  }
}

async function loadAccount(addr: Address, asWallet: boolean) {
  if (!state.pools.length) await loadPools();
  state.loading = true;
  state.status = "残高とロックを読み込んでいます…";
  render();
  try {
    const net = getActiveNetwork();
    const known: Address[] = [net.token42];
    if (net.towelOfficial) known.push(net.towelOfficial);
    if (net.towelOther) known.push(net.towelOther);
    const block = await client().getBlockNumber();
    const [walletLps, locked, bals] = await Promise.all([
      fetchWalletLps(client(), state.pools, addr, block),
      net.locker ? fetchLockedBatches(client(), state.pools, addr, block) : Promise.resolve([] as LockedBatch[]),
      fetchBalances(
        client(),
        [...known, ...state.pools.flatMap((p) => [p.token0, p.token1])],
        addr,
        block,
      ),
    ]);
    state.walletLps = walletLps;
    state.locked = locked;
    state.native = bals.native;
    state.erc20 = bals.erc20;
    state.blockNumber = block;
    if (asWallet) state.address = addr;
    else state.inspect = addr;
    const lockN = locked.length;
    state.status = net.locker
      ? `ウォレット LP ${walletLps.length} 件、ロック中バッチ ${lockN} 件（ブロック ${block.toString()}）。`
      : `ウォレット LP ${walletLps.length} 件（ブロック ${block.toString()}）。ロッカーはこのネットワークでは未対応です。`;
    void refreshAddAllowances();
  } catch (err) {
    state.error = `アカウント情報の取得に失敗しました: ${formatErr(err)}`;
    state.status = "";
    toast(state.error, "err");
  } finally {
    state.loading = false;
    render();
  }
}

async function onConnect() {
  try {
    const { address, walletClient, provider } = await connectWallet();
    state.address = address;
    state.wallet = walletClient;
    state.provider = provider;
    state.chainOk = (await currentChainId(provider)) === getActiveNetwork().chainId;
    watchWallet(provider, {
      accounts: (accs) => {
        if (!accs.length) {
          state.address = null;
          state.walletLps = [];
          render();
          return;
        }
        void loadAccount(accs[0] as Address, true);
      },
      chain: () => {
        void (async () => {
          if (state.provider) state.chainOk = (await currentChainId(state.provider)) === getActiveNetwork().chainId;
          render();
        })();
      },
    });
    toast("ウォレットを接続しました", "ok");
    await loadAccount(address, true);
  } catch (err) {
    setError(formatErr(err));
  }
}

async function onSwitchChain() {
  if (!state.provider) return;
  try {
    await ensureChain(state.provider);
    state.chainOk = true;
    render();
    toast(`${getActiveNetwork().chainName} に切り替えました`, "ok");
  } catch (err) {
    setError(formatErr(err));
  }
}

function selectedAddPool(): Pool | undefined {
  return state.pools.find((p) => p.address.toLowerCase() === state.addPool.toLowerCase());
}

function selectedRemoveLp(): WalletLp | undefined {
  return state.walletLps.find((w) => w.pool.address.toLowerCase() === state.removePool.toLowerCase());
}

function onAddInput(side: 0 | 1, value: string) {
  state.lastEdited = side;
  if (side === 0) state.add0 = value;
  else state.add1 = value;
  const pool = selectedAddPool();
  if (!pool || pool.reserve0 === 0n || pool.reserve1 === 0n) {
    render();
    return;
  }
  try {
    if (side === 0 && value.trim()) {
      const a = parseUnits(value, pool.token0Info.decimals);
      const b = quote(a, pool.reserve0, pool.reserve1);
      state.add1 = formatUnits(b, pool.token1Info.decimals, 8);
    } else if (side === 1 && value.trim()) {
      const b = parseUnits(value, pool.token1Info.decimals);
      const a = quote(b, pool.reserve1, pool.reserve0);
      state.add0 = formatUnits(a, pool.token0Info.decimals, 8);
    }
  } catch {
    /* 入力途中は無視 */
  }
  render();
  scheduleAllowanceRefresh();
}

function spendableOf(token: Address): bigint {
  const bal = tokenBalance(token);
  if (isNative42(token)) return capSpendable(bal, MIN_GAS_RESERVE_WEI);
  return bal;
}

function setAddPercent(pct: number, side?: 0 | 1) {
  const pool = selectedAddPool();
  if (!pool) return;
  const s = side ?? state.lastEdited;
  const token = s === 0 ? pool.token0 : pool.token1;
  const info = s === 0 ? pool.token0Info : pool.token1Info;
  const amt = (spendableOf(token) * BigInt(pct)) / 100n;
  onAddInput(s, formatUnits(amt, info.decimals, 8));
}

let allowTimer: number | undefined;
function scheduleAllowanceRefresh() {
  window.clearTimeout(allowTimer);
  allowTimer = window.setTimeout(() => void refreshAddAllowances(), 400);
}

async function refreshAddAllowances() {
  if (!state.address || !state.chainOk) {
    state.addNeedsApprove = [];
    return;
  }
  const pool = selectedAddPool();
  if (!pool || !state.add0.trim() || !state.add1.trim()) {
    state.addNeedsApprove = [];
    return;
  }
  state.addAllowanceBusy = true;
  render();
  try {
    const plan = await prepareAdd();
    state.addNeedsApprove = plan.approvals.filter((a) => a.current < a.needed);
  } catch {
    state.addNeedsApprove = [];
  } finally {
    state.addAllowanceBusy = false;
    render();
  }
}

async function prepareAdd(): Promise<AddPlan> {
  if (!state.address) throw new Error("先にウォレットを接続してください。");
  if (!state.chainOk) throw new Error(`チェーンを ${getActiveNetwork().chainName} に切り替えてください。`);
  const pool = selectedAddPool();
  if (!pool) throw new Error("ペアを選択してください。");
  const amount0 = parseUnits(state.add0, pool.token0Info.decimals);
  const amount1 = parseUnits(state.add1, pool.token1Info.decimals);
  const slippageBps = parseSlippageBps(state.slippage);
  const deadline = deadlineUnix(Number(state.deadlineMin));
  const gasPrice = await client().getGasPrice();
  const allowances = new Map<string, bigint>();
  const tokensToCheck = pool.is42Pair
    ? [isNative42(pool.token0) ? pool.token1 : pool.token0]
    : [pool.token0, pool.token1];
  for (const t of tokensToCheck) {
    allowances.set(t.toLowerCase(), await readAllowance(client(), t, state.address));
  }
  return planAdd({
    pool,
    amount0Desired: amount0,
    amount1Desired: amount1,
    slippageBps,
    deadline,
    allowances,
    nativeBalance: spendable42(state.native, state.erc20.get(getActiveNetwork().token42.toLowerCase())),
    gasPrice,
  });
}

async function prepareRemove(): Promise<RemovePlan> {
  if (!state.address) throw new Error("先にウォレットを接続してください。");
  if (!state.chainOk) throw new Error(`チェーンを ${getActiveNetwork().chainName} に切り替えてください。`);
  const held = selectedRemoveLp();
  if (!held) throw new Error("解除する LP を選択してください（ロック中は解除できません）。");
  const liquidity = lpAmountFromBps(held.balance, BigInt(state.removeBps));
  if (liquidity <= 0n) throw new Error("解除量が 0 です。");
  const slippageBps = parseSlippageBps(state.slippage);
  const deadline = deadlineUnix(Number(state.deadlineMin));
  const lpAllowance = await readAllowance(client(), held.pool.address, state.address);
  return planRemove({ pool: held.pool, liquidity, slippageBps, deadline, lpAllowance });
}

async function startAdd() {
  try {
    const plan = await prepareAdd();
    const need = plan.approvals.filter((a) => a.current < a.needed);
    if (need.length) {
      state.confirm = { kind: "approve", token: need[0].token, symbol: need[0].symbol, amount: need[0].needed, next: "add" };
    } else {
      state.confirm = { kind: "add", plan };
    }
    render();
  } catch (err) {
    setError(formatErr(err));
  }
}

async function startRemove() {
  try {
    const plan = await prepareRemove();
    state.confirm = { kind: "remove", plan };
    render();
  } catch (err) {
    setError(formatErr(err));
  }
}

async function confirmOk() {
  const c = state.confirm;
  if (!c || !state.wallet || !state.address) return;
  state.confirm = null;
  state.loading = true;
  state.txHash = null;
  render();
  try {
    if (c.kind === "approve") {
      setStatus(`${c.symbol} の承認（必要額のみ）を送信します…`);
      const hash = await sendApprove(state.wallet, c.token, c.amount, state.address);
      state.txHash = hash;
      setStatus("承認の確定を待っています…");
      await client().waitForTransactionReceipt({ hash });
      if (c.next === "add") {
        const plan = await prepareAdd();
        const still = plan.approvals.filter((a) => a.current < a.needed);
        if (still.length) {
          state.confirm = { kind: "approve", token: still[0].token, symbol: still[0].symbol, amount: still[0].needed, next: "add" };
          state.loading = false;
          setStatus("続けて次のトークンを承認してください。");
          return;
        }
        state.confirm = { kind: "add", plan };
        state.loading = false;
        render();
        return;
      }
      if (c.next === "remove") {
        const plan = await prepareRemove();
        state.confirm = { kind: "remove", plan };
        state.loading = false;
        setStatus("承認が完了しました。解除内容を確認してください。");
        render();
        return;
      }
    } else if (c.kind === "add") {
      setStatus("流動性の追加を送信します…");
      const hash = await sendAdd(state.wallet, c.plan, state.address);
      state.txHash = hash;
      setStatus("追加の確定を待っています…");
      await client().waitForTransactionReceipt({ hash });
      setStatus("流動性を追加しました。", true);
      await loadAccount(state.address, true);
    } else if (c.kind === "remove") {
      let permit = null;
      if (c.plan.lpAllowance < c.plan.liquidity) {
        setStatus("可能なら permit 署名を試します…");
        permit = await trySignLpPermit(
          state.wallet,
          client(),
          c.plan.pool,
          state.address,
          c.plan.liquidity,
          c.plan.deadline,
        );
        if (!permit) {
          state.confirm = {
            kind: "approve",
            token: c.plan.pool.address,
            symbol: "NUTRI-V2",
            amount: c.plan.liquidity,
            next: "remove",
          };
          state.loading = false;
          setStatus("permit が使えないため、LP の承認が必要です。");
          render();
          return;
        }
      }
      setStatus("流動性の解除を送信します…");
      const hash = await sendRemove(state.wallet, c.plan, state.address, permit);
      state.txHash = hash;
      setStatus("解除の確定を待っています…");
      await client().waitForTransactionReceipt({ hash });
      setStatus("流動性を解除しました。", true);
      await loadAccount(state.address, true);
    }
  } catch (err) {
    state.loading = false;
    setError(formatErr(err));
    return;
  }
  state.loading = false;
  render();
}

function filteredPools(): Pool[] {
  const q = state.poolQuery.trim().toLowerCase();
  let list = state.pools.filter((p) => (state.showThin ? true : !p.thin) || p.involvesOfficialTowel || p.involvesOtherTowel);
  if (!state.showThin) {
    list = state.pools.filter((p) => !p.thin || p.involvesOfficialTowel || p.involvesOtherTowel);
  }
  if (q) {
    list = state.pools.filter((p) => {
      const label = pairLabel(p).toLowerCase();
      return (
        label.includes(q) ||
        p.address.toLowerCase().includes(q) ||
        p.token0.toLowerCase().includes(q) ||
        p.token1.toLowerCase().includes(q) ||
        p.token0Info.symbol.toLowerCase().includes(q) ||
        p.token1Info.symbol.toLowerCase().includes(q)
      );
    });
    if (!state.showThin) list = list.filter((p) => !p.thin || q.length >= 2);
  }
  const copy = [...list];
  copy.sort((a, b) => {
    if (state.poolSort === "index") return a.index - b.index;
    if (state.poolSort === "symbol") return pairLabel(a).localeCompare(pairLabel(b), "ja");
    if (state.poolSort === "supply") return b.totalSupply > a.totalSupply ? 1 : b.totalSupply < a.totalSupply ? -1 : 0;
    if (state.poolSort === "tvl") {
      const ta = poolTvl(a) ?? -1;
      const tb = poolTvl(b) ?? -1;
      if (tb !== ta) return tb - ta;
    }
    const liq42 = (p: Pool) => {
      if (isNative42(p.token0)) return p.reserve0;
      if (isNative42(p.token1)) return p.reserve1;
      return 0n;
    };
    const da = liq42(a);
    const db = liq42(b);
    if (db !== da) return db > da ? 1 : -1;
    return b.totalSupply > a.totalSupply ? 1 : b.totalSupply < a.totalSupply ? -1 : 0;
  });
  return copy;
}

function tokenBalance(addr: Address): bigint {
  if (isNative42(addr)) return spendable42(state.native, state.erc20.get(addr.toLowerCase()));
  return state.erc20.get(addr.toLowerCase()) ?? 0n;
}

function viewingAddr(): Address | null {
  return state.address ?? state.inspect;
}

function gotoTab(tab: Tab, pool?: string) {
  state.tab = tab;
  if (pool && tab === "add") {
    state.addPool = pool;
    state.add0 = "";
    state.add1 = "";
  }
  if (pool && tab === "remove") state.removePool = pool;
  render();
}

function renderHeader(): string {
  const net = getActiveNetwork();
  const connected = state.address
    ? `${addrChip(state.address, { size: 4 })}
       <div class="pill ${state.chainOk ? "ok" : "bad"}">${state.chainOk ? escapeHtml(net.chainName) : "別チェーン"}</div>`
    : `<div class="pill">未接続</div>`;
  const switchBtn = state.address && !state.chainOk
    ? `<button class="btn sm" data-act="switch">チェーンを切替</button>`
    : "";
  const testBadge = net.id === "testnet" ? `<span class="badge-testnet" title="テストネット">TESTNET</span>` : "";
  return `
    <header class="top">
      <div class="brand">
        <div class="mark" aria-hidden="true">42</div>
        <div class="wordmark">
          <h1>LP Manager ${testBadge}<button type="button" class="badge-unofficial" data-act="goto-info">非公式</button></h1>
          <p>Don't Panic Finance · ${escapeHtml(net.chainName)}</p>
        </div>
      </div>
      <div class="wallet-box">
        <div class="net-switch" role="group" aria-label="ネットワーク">
          <button type="button" class="net-btn ${net.id === "mainnet" ? "on" : ""}" data-act="set-network" data-network="mainnet">メインネット</button>
          <button type="button" class="net-btn ${net.id === "testnet" ? "on" : ""}" data-act="set-network" data-network="testnet">テストネット</button>
        </div>
        ${connected}
        ${switchBtn}
        ${
          state.address
            ? `<button class="btn sm" data-act="reload-account" ${state.loading ? "disabled" : ""}>更新</button>`
            : `<button class="btn primary sm" data-act="connect">ウォレットを接続</button>`
        }
      </div>
    </header>
    <div class="notice-line">
      <span>Don't Panic Finance の非公式ツールです。少額で試してください。${net.id === "testnet" ? " いまはテストネットです。" : ""}</span>
      <button type="button" class="linkish" data-act="goto-info" style="background:none;border:0;padding:0;color:var(--gold);cursor:pointer;font:inherit">くわしく・コントラクト</button>
    </div>
  `;
}

function renderTabs(): string {
  const tabs: [Tab, string][] = [
    ["pools", "プール"],
    ["mine", "マイ LP"],
    ["add", "追加"],
    ["remove", "解除"],
    ["info", "情報"],
  ];
  return `<nav class="tabs" role="tablist">${tabs
    .map(([id, label]) => `<button type="button" class="tab ${state.tab === id ? "active" : ""}" data-tab="${id}">${label}</button>`)
    .join("")}</nav>`;
}

function tagsFor(p: Pool): string {
  return [
    p.is42Pair ? `<span class="tag gold">${escapeHtml(nativeSymbol())}</span>` : "",
    p.thin ? '<span class="tag warn">薄い</span>' : "",
    p.involvesOfficialTowel ? '<span class="tag gold">公式TOWEL</span>' : "",
    p.involvesOtherTowel ? '<span class="tag danger">別TOWEL</span>' : "",
  ].join("");
}

function lpCards(items: WalletLp[], locked: boolean): string {
  if (!items.length) {
    return locked
      ? ""
      : `<div class="empty"><h3>解除できる LP はありません</h3><p>ウォレット内の NUTRI-V2 だけが解除できます。ファームに預けた分は下のロック中に表示され、unlock まで外せません。</p></div>`;
  }
  return `<div class="card-grid">${items
    .map((w) => {
      const p = w.pool;
      return `<article class="lp-card">
        <div class="top-row">
          <div class="pair-cell">
            ${pairIconsHtml(p.token0Info, p.token1Info, "lg")}
            <div class="pair-meta">
              <div class="pair-name">${escapeHtml(pairLabel(p))} ${tagsFor(p)}</div>
              <div class="faint">シェア ${formatSharePct(w.balance, p.totalSupply)}</div>
            </div>
          </div>
          ${locked ? '<span class="tag danger">解除不可</span>' : ""}
        </div>
        <div class="lp-amt">${formatUnits(w.balance, 18, 6)} LP</div>
        <div class="lp-under">${escapeHtml(formatToken(w.amount0, p.token0Info.decimals, displaySymbol(p.token0Info), 4))} ／ ${escapeHtml(formatToken(w.amount1, p.token1Info.decimals, displaySymbol(p.token1Info), 4))}</div>
        <div class="row-actions">
          <button class="btn sm" data-act="goto-add" data-pool="${p.address}">追加</button>
          ${
            locked
              ? `<button class="btn sm" disabled title="ロック中は解除できません">解除</button>`
              : `<button class="btn sm" data-act="goto-remove" data-pool="${p.address}">解除</button>`
          }
        </div>
      </article>`;
    })
    .join("")}</div>`;
}

function renderMine(): string {
  const net = getActiveNetwork();
  const viewing = viewingAddr();
  const towelOff = net.towelOfficial ? (state.erc20.get(net.towelOfficial.toLowerCase()) ?? 0n) : null;
  const towelOther = net.towelOther ? (state.erc20.get(net.towelOther.toLowerCase()) ?? 0n) : null;
  const lockedLps = groupLocked(state.locked);
  const bals = viewing
    ? `<div class="stats">
        <div class="stat"><div class="k">${escapeHtml(nativeSymbol(net))}（ネイティブ）</div><div class="v">${formatUnits(state.native, 18, 4)}</div></div>
        <div class="stat"><div class="k">公式 TOWEL</div><div class="v">${towelOff == null ? "未対応" : formatUnits(towelOff, 18, 4)}</div></div>
        <div class="stat"><div class="k">同名別 TOWEL</div><div class="v">${towelOther == null ? "未対応" : formatUnits(towelOther, 18, 4)}</div></div>
        <div class="stat"><div class="k">ロック中バッチ</div><div class="v">${net.locker ? String(state.locked.length) : "未対応"}</div></div>
      </div>`
    : "";
  return `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>アカウント</h2>
          <p class="hint" style="margin:6px 0 0">接続しなくても、アドレスを指定して保有${net.locker ? "とロック" : ""}を表示できます。</p>
        </div>
      </div>
      <div class="inspect-row">
        <input id="inspect-addr" type="text" placeholder="0x… を表示" value="${escapeHtml(state.inspectInput)}" />
        <button class="btn" data-act="inspect">表示</button>
      </div>
      ${
        viewing
          ? `<p class="muted" style="margin:12px 0 0">表示中 ${addrChip(viewing)}${state.address && state.inspect && state.address.toLowerCase() !== state.inspect.toLowerCase() ? "（参照）" : ""}</p>`
          : `<div class="empty" style="padding:24px 8px"><h3>まだ表示するアドレスがありません</h3><p>右上からウォレットを接続するか、上の欄にアドレスを入力してください。</p></div>`
      }
      ${bals}
    </section>
    <section class="panel">
      <div class="panel-head"><h2>ウォレット保有 LP <span class="hint">解除できます</span></h2></div>
      ${lpCards(state.walletLps, false)}
    </section>
    <section class="panel" data-locked-panel="${net.locker ? "1" : "0"}">
      <div class="panel-head"><h2>ロック中の LP</h2></div>
      ${
        net.locker
          ? `<div class="lock-banner">
        ファームのロッカーに預けられており、<strong>unlock 時刻までこの画面から解除（removeLiquidity）はできません</strong>。ロッカーは explorer で unverified です。
        <div class="locker-line">ロッカー ${addrChip(net.locker)}</div>
      </div>
      ${renderLocked(state.locked, lockedLps)}`
          : `<div class="empty"><h3>このネットワークでは未対応です</h3><p>congeladorErc20 ロッカーはテストネット上にありません。ロック中 LP の表示と解除制限の確認はメインネットで行ってください。</p></div>`
      }
    </section>
  `;
}

function groupLocked(batches: LockedBatch[]): WalletLp[] {
  const map = new Map<string, WalletLp>();
  for (const b of batches) {
    if (!b.pool) continue;
    const k = b.pool.address.toLowerCase();
    const cur = map.get(k);
    if (cur) {
      cur.balance += b.amount;
      cur.amount0 += b.amount0;
      cur.amount1 += b.amount1;
    } else {
      map.set(k, { pool: b.pool, balance: b.amount, amount0: b.amount0, amount1: b.amount1 });
    }
  }
  return [...map.values()];
}

function renderLocked(batches: LockedBatch[], grouped: WalletLp[]): string {
  if (!batches.length) {
    return `<div class="empty"><h3>ロック中のバッチはありません</h3><p>congeladorErc20 に預けた NUTRI-V2 があれば、ここに unlock 時刻つきで表示されます。</p></div>`;
  }
  const rows = batches
    .map((b) => {
      const label = b.pool ? pairLabel(b.pool) : shortAddr(b.token);
      const icons = b.pool ? pairIconsHtml(b.pool.token0Info, b.pool.token1Info, "sm") : "";
      const under = b.pool
        ? `${formatToken(b.amount0, b.pool.token0Info.decimals, displaySymbol(b.pool.token0Info))} / ${formatToken(b.amount1, b.pool.token1Info.decimals, displaySymbol(b.pool.token1Info))}`
        : "（未知の LP）";
      return `<tr>
        <td data-label="ID" class="mono">${b.id.toString()}</td>
        <td data-label="ペア"><div class="pair-cell">${icons}<span>${escapeHtml(label)} ${b.unlocked ? '<span class="tag warn">unlock 済み（未引出の可能性）</span>' : '<span class="tag danger">解除不可</span>'}</span></div></td>
        <td data-label="LP" class="num">${formatUnits(b.amount, 18, 6)}</td>
        <td data-label="原資産換算" class="num">${escapeHtml(under)}</td>
        <td data-label="開始">${formatJst(Number(b.start))}</td>
        <td data-label="unlock（JST）">${formatJst(Number(b.end))}</td>
        <td data-label="期間" class="nowrap">${(Number(b.duration) / 86400).toFixed(0)}日</td>
      </tr>`;
    })
    .join("");
  return `
    <p class="muted">合計 ${batches.length} バッチ。種別ごとの合計:</p>
    ${lpCards(grouped, true)}
    <h3>バッチ詳細</h3>
    <div class="table-wrap"><table class="batch-table">
      <thead><tr>
        <th>ID</th><th>ペア</th><th class="num">LP</th><th class="num">原資産換算</th>
        <th>開始</th><th>unlock（JST）</th><th class="nowrap">期間</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  `;
}

function skeleton(): string {
  return `<div class="skel-list">${Array.from({ length: 6 }, () => `<div class="skel-row"><div class="skel av"></div><div class="skel t"></div><div class="skel n"></div></div>`).join("")}</div>`;
}

function renderPools(): string {
  if (state.loading && !state.pools.length) {
    return `<section class="panel"><div class="panel-head"><h2>プール</h2></div>${skeleton()}</section>`;
  }
  const list = filteredPools();
  const towelOfficial = state.pools.filter((p) => p.involvesOfficialTowel);
  const towelOther = state.pools.filter((p) => p.involvesOtherTowel);
  const pairs42 = state.pools.filter((p) => p.is42Pair);
  const priced = state.pools.map((p) => poolTvl(p)).filter((n): n is number => n != null);
  const tvlSum = priced.reduce((a, b) => a + b, 0);
  const rows = list
    .map((p) => {
      const tvl = poolTvl(p);
      const cls = [p.thin ? "thin" : "", p.involvesOfficialTowel ? "towel-official" : "", p.involvesOtherTowel ? "towel-other" : ""]
        .filter(Boolean)
        .join(" ");
      return `<tr class="${cls}">
        <td class="pair-td" data-label="ペア">
          <div class="pair-cell">
            ${pairIconsHtml(p.token0Info, p.token1Info)}
            <div class="pair-meta">
              <div class="pair-name">${escapeHtml(pairLabel(p))} ${tagsFor(p)}</div>
              <div>${addrChip(p.address, { size: 3 })}</div>
            </div>
          </div>
        </td>
        <td data-label="TVL（推定）" class="num">
          <div class="tvl-cell">
            <div class="tvl">${getActiveNetwork().usdt ? formatUsdEstimate(tvl) : "未対応"}</div>
            ${getActiveNetwork().usdt ? '<span class="tvl-note">※推定</span>' : '<span class="tvl-note">USDT なし</span>'}
          </div>
        </td>
        <td data-label="リザーブ" class="reserves num">${escapeHtml(formatToken(p.reserve0, p.token0Info.decimals, displaySymbol(p.token0Info), 4))}<br>${escapeHtml(formatToken(p.reserve1, p.token1Info.decimals, displaySymbol(p.token1Info), 4))}</td>
        <td data-label="LP 供給" class="num">${formatUnits(p.totalSupply, 18, 4)}</td>
        <td class="actions-td" data-label="">
          <div class="row-actions">
            <button class="btn sm" data-act="goto-add" data-pool="${p.address}">追加</button>
            <button class="btn sm" data-act="goto-remove" data-pool="${p.address}">解除</button>
          </div>
        </td>
      </tr>`;
    })
    .join("");
  const empty = !list.length
    ? `<div class="empty"><h3>表示できるペアがありません</h3><p>検索条件を変えるか、「薄いプールも表示」をオンにしてください。このツールは既存の Factory ペアだけを扱います。</p></div>`
    : "";
  return `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>プール</h2>
          <p class="hint" style="margin:6px 0 0">${getActiveNetwork().usdt ? "TVL は USDT / " + nativeSymbol() + " リザーブからの推定です。" : "このネットワークには USDT が無いため、TVL 推定は未対応です。"}</p>
        </div>
      </div>
      <div class="stats">
        <div class="stat"><div class="k">ペア数</div><div class="v">${state.pools.length}</div><div class="s">表示中 ${list.length}</div></div>
        <div class="stat"><div class="k">42 ペア</div><div class="v">${pairs42.length}</div></div>
        <div class="stat"><div class="k">推定 TVL 合計</div><div class="v">${getActiveNetwork().usdt ? formatUsdEstimate(priced.length ? tvlSum : null) : "未対応"}</div><div class="s">${getActiveNetwork().usdt ? `※推定 · 価格の付いた ${priced.length} 件` : "USDT が無いため TVL は推定しません"}</div></div>
        <div class="stat"><div class="k">${escapeHtml(nativeSymbol())} の推定単価</div><div class="v">${!getActiveNetwork().usdt ? "未対応" : state.usdPer42 == null ? "—" : "$" + state.usdPer42.toPrecision(3)}</div><div class="s">${getActiveNetwork().usdt ? "USDT ペアから ※推定" : "USDT はテストネットで未対応"}</div></div>
      </div>
      ${
        towelOfficial.length || towelOther.length
          ? `<div class="alert ${towelOther.length ? "danger" : "info"}">公式 TOWEL を含むペア: <strong>${towelOfficial.length}</strong> 件 ／ 同名の別 TOWEL を含むペア: <strong>${towelOther.length}</strong> 件。公式ラッパーは区別して表示します。</div>`
          : (() => {
              const official = getActiveNetwork().towelOfficial;
              return official
                ? `<p class="faint" style="margin:0 0 12px">公式 TOWEL（${shortAddr(official, 4)}）を含むペアは、現在ありません。</p>`
                : `<p class="faint" style="margin:0 0 12px">公式 TOWEL の識別はこのネットワークでは未対応です。</p>`;
            })()
      }
      <div class="toolbar">
        <div class="search">${searchIcon()}<input id="pool-q" type="search" placeholder="シンボルやアドレスで検索" value="${escapeHtml(state.poolQuery)}" /></div>
        <select id="pool-sort">
          <option value="liq42" ${state.poolSort === "liq42" ? "selected" : ""}>42 リザーブ順</option>
          <option value="tvl" ${state.poolSort === "tvl" ? "selected" : ""}>推定 TVL 順</option>
          <option value="supply" ${state.poolSort === "supply" ? "selected" : ""}>LP 供給順</option>
          <option value="symbol" ${state.poolSort === "symbol" ? "selected" : ""}>名前順</option>
          <option value="index" ${state.poolSort === "index" ? "selected" : ""}>Factory 順</option>
        </select>
        <label class="check"><input type="checkbox" id="show-thin" ${state.showThin ? "checked" : ""} /> 薄いプールも表示</label>
      </div>
      ${empty}
      ${
        list.length
          ? `<div class="table-wrap"><table class="pool-table">
        <thead><tr>
          <th>ペア</th>
          <th class="num">TVL</th>
          <th class="num">リザーブ</th>
          <th class="num">LP 供給</th>
          <th></th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>`
          : ""
      }
    </section>
  `;
}

function poolOptions(selected: string, onlyHeld = false): string {
  const src = onlyHeld ? state.walletLps.map((w) => w.pool) : state.pools;
  const rich = src.filter((p) => !p.thin);
  const thin = src.filter((p) => p.thin);
  const opt = (p: Pool) =>
    `<option value="${p.address}" ${p.address.toLowerCase() === selected.toLowerCase() ? "selected" : ""}>${escapeHtml(
      pairLabel(p),
    )}${p.thin ? "（薄い）" : ""}</option>`;
  return `${rich.map(opt).join("")}${thin.length ? `<optgroup label="流動性の少ないペア">${thin.map(opt).join("")}</optgroup>` : ""}`;
}

function pctButtons(current?: number, attr = "data-pct"): string {
  return `<div class="pct-row">${[25, 50, 75, 100]
    .map((n) => `<button type="button" class="pct-btn ${current === n ? "on" : ""}" ${attr}="${n}">${n === 100 ? "MAX" : n + "%"}</button>`)
    .join("")}</div>`;
}

function addCta(): { label: string; disabled: boolean; act: string } {
  if (!state.address) return { label: "ウォレットを接続", disabled: false, act: "connect" };
  if (!state.chainOk) return { label: "チェーンを切替", disabled: false, act: "switch" };
  if (!selectedAddPool()) return { label: "ペアを選択", disabled: true, act: "start-add" };
  if (!state.add0.trim() || !state.add1.trim()) return { label: "数量を入力", disabled: true, act: "start-add" };
  if (state.addAllowanceBusy) return { label: "承認状況を確認中…", disabled: true, act: "start-add" };
  if (state.addNeedsApprove.length) {
    const s = state.addNeedsApprove[0];
    return { label: `${s.symbol} を承認（必要額）`, disabled: state.loading, act: "start-add" };
  }
  return { label: "流動性を追加", disabled: state.loading, act: "start-add" };
}

function tokenRow(side: 0 | 1, pool: Pool | undefined): string {
  const info = pool ? (side === 0 ? pool.token0Info : pool.token1Info) : null;
  const token = pool ? (side === 0 ? pool.token0 : pool.token1) : null;
  const value = side === 0 ? state.add0 : state.add1;
  const id = side === 0 ? "add0" : "add1";
  const bal = info && token && viewingAddr() ? formatUnits(tokenBalance(token), info.decimals, 6) : "—";
  const gasNote = token && isNative42(token) ? `MAX はガス分（下限 0.02 ${nativeSymbol()}）を残します` : "";
  return `
    <div class="token-row">
      <div class="token-row-top">
        <span>${side === 0 ? "トークン A" : "トークン B"}</span>
        <span class="bal-line">残高 ${escapeHtml(bal)}
          ${info ? `<button type="button" class="max-btn" data-max="${side}">MAX</button>` : ""}
        </span>
      </div>
      <div class="token-row-mid">
        ${
          info
            ? `<span class="token-pill">${avatarHtml(info, "sm")}<span>${escapeHtml(displaySymbol(info))}</span></span>`
            : `<span class="token-pill">—</span>`
        }
        <input type="text" id="${id}" inputmode="decimal" value="${escapeHtml(value)}" placeholder="0.0" autocomplete="off" />
      </div>
      ${gasNote ? `<div class="faint" style="margin-top:6px">${gasNote}</div>` : ""}
    </div>`;
}

function renderAdd(): string {
  const pool = selectedAddPool();
  const need = state.addNeedsApprove.length > 0;
  const step2 = !need && !!(state.add0.trim() && state.add1.trim());
  const cta = addCta();
  const tvl = pool ? poolTvl(pool) : null;
  const warnings = pool
    ? [
        pool.thin
          ? `<div class="alert warn">このペアの流動性は非常に小さいです。初回に近い追加は価格を自分で決めることになり、資金を失う可能性があります。</div>`
          : "",
        pool.involvesOfficialTowel ? `<div class="alert info">公式 TOWEL を含むペアです。${escapeHtml(nativeSymbol())} の代わりにはなりません。</div>` : "",
        pool.involvesOtherTowel ? `<div class="alert danger">同名の別 TOWEL を含むペアです。公式ラッパーではありません。</div>` : "",
      ].join("")
    : "";
  return `
    <div class="swap-wrap">
      <section class="panel swap-card">
        <div class="swap-head">
          <h2>流動性を追加</h2>
          ${pool ? `<span class="faint">${pool.is42Pair ? "addLiquidityETH" : "addLiquidity"}</span>` : ""}
        </div>
        <div class="field" style="margin-bottom:12px">
          <label>ペア（既存の Factory ペアのみ。新規作成はしません）</label>
          <select id="add-pool">${poolOptions(state.addPool)}</select>
        </div>
        ${
          pool
            ? `<div class="muted" style="display:flex;gap:10px;align-items:center;margin:0 0 12px;flex-wrap:wrap">
            ${pairIconsHtml(pool.token0Info, pool.token1Info)}
            <strong>${escapeHtml(pairLabel(pool))}</strong>
            ${tagsFor(pool)}
            <span>TVL ${getActiveNetwork().usdt ? formatUsdEstimate(tvl) + ' <span class="tvl-note" style="display:inline">※推定</span>' : "未対応"}</span>
          </div>
          <p class="faint" style="margin:-4px 0 12px">リザーブ ${escapeHtml(formatToken(pool.reserve0, pool.token0Info.decimals, displaySymbol(pool.token0Info), 4))} ／ ${escapeHtml(formatToken(pool.reserve1, pool.token1Info.decimals, displaySymbol(pool.token1Info), 4))}</p>`
            : ""
        }
        ${warnings}
        ${tokenRow(0, pool)}
        <div class="plus-divider"><span>+</span></div>
        ${tokenRow(1, pool)}
        ${pctButtons()}
        <div class="settings">
          <div class="field"><label>スリッページ（%）既定 0.5</label><input type="text" id="slippage" value="${escapeHtml(state.slippage)}" /></div>
          <div class="field"><label>期限（分）既定 20</label><input type="number" id="deadline" min="1" max="1440" value="${escapeHtml(state.deadlineMin)}" /></div>
        </div>
        <div class="steps">
          <div class="step ${need ? "on" : step2 ? "done" : ""}"><i>1</i> 承認（必要額）</div>
          <div class="step-line"></div>
          <div class="step ${step2 && !need ? "on" : ""}"><i>2</i> 追加</div>
        </div>
        <p class="faint" style="margin:0 0 12px">承認は必要額だけです。無制限 approve は使いません。ネイティブ（${escapeHtml(nativeSymbol())}）ペアではガス分を残します。</p>
        <button class="btn primary block" data-act="${cta.act}" ${cta.disabled ? "disabled" : ""}>${escapeHtml(cta.label)}</button>
      </section>
    </div>
  `;
}

function removeCta(): { label: string; disabled: boolean; act: string } {
  if (!state.address) return { label: "ウォレットを接続", disabled: false, act: "connect" };
  if (!state.chainOk) return { label: "チェーンを切替", disabled: false, act: "switch" };
  if (!state.walletLps.length) return { label: "解除できる LP がありません", disabled: true, act: "start-remove" };
  if (!selectedRemoveLp()) return { label: "解除する LP を選択", disabled: true, act: "start-remove" };
  return { label: "確認して解除", disabled: state.loading, act: "start-remove" };
}

function renderRemove(): string {
  if (!state.removePool && state.walletLps[0]) state.removePool = state.walletLps[0].pool.address;
  const held = selectedRemoveLp();
  const cta = removeCta();
  const pct = Math.round(state.removeBps / 100);
  let preview = "";
  if (held) {
    const liq = lpAmountFromBps(held.balance, BigInt(state.removeBps));
    const a0 = (held.amount0 * liq) / (held.balance === 0n ? 1n : held.balance);
    const a1 = (held.amount1 * liq) / (held.balance === 0n ? 1n : held.balance);
    preview = `
      <div class="token-row">
        <div class="token-row-top"><span>受取見込み</span><span class="faint">${held.pool.is42Pair ? "removeLiquidityETH" : "removeLiquidity"}</span></div>
        <div class="token-row-mid" style="flex-wrap:wrap;gap:12px">
          <span class="token-pill">${avatarHtml(held.pool.token0Info, "sm")}${escapeHtml(formatToken(a0, held.pool.token0Info.decimals, displaySymbol(held.pool.token0Info), 6))}</span>
          <span class="token-pill">${avatarHtml(held.pool.token1Info, "sm")}${escapeHtml(formatToken(a1, held.pool.token1Info.decimals, displaySymbol(held.pool.token1Info), 6))}</span>
        </div>
        <p class="faint" style="margin:8px 0 0">解除する LP ${formatUnits(liq, 18, 8)} / 保有 ${formatUnits(held.balance, 18, 8)}</p>
      </div>`;
  }
  const empty = !state.walletLps.length
    ? `<div class="empty"><h3>解除できるウォレット内 LP がありません</h3><p>ロック中の分は「マイ LP」に表示されます。unlock までは解除できません。</p></div>`
    : "";
  return `
    <div class="swap-wrap">
      <section class="panel swap-card">
        <div class="swap-head"><h2>流動性を解除</h2></div>
        ${empty}
        ${
          state.walletLps.length
            ? `<div class="field" style="margin-bottom:12px">
          <label>ウォレット内の LP（ロック中は選べません）</label>
          <select id="remove-pool">${poolOptions(state.removePool, true)}</select>
        </div>
        ${
          held
            ? `<div class="muted" style="display:flex;gap:10px;align-items:center;margin:0 0 12px;flex-wrap:wrap">
            ${pairIconsHtml(held.pool.token0Info, held.pool.token1Info)}
            <strong>${escapeHtml(pairLabel(held.pool))}</strong>
            ${tagsFor(held.pool)}
          </div>`
            : ""
        }
        <div class="field">
          <label>割合: ${pct}%</label>
          <input class="range" type="range" id="remove-bps" min="1" max="10000" value="${state.removeBps}" />
        </div>
        ${pctButtons(pct, "data-remove-pct")}
        ${preview}
        <div class="settings">
          <div class="field"><label>スリッページ（%）</label><input type="text" id="slippage" value="${escapeHtml(state.slippage)}" /></div>
          <div class="field"><label>期限（分）</label><input type="number" id="deadline" min="1" max="1440" value="${escapeHtml(state.deadlineMin)}" /></div>
        </div>
        <div class="steps">
          <div class="step on"><i>1</i> 確認（permit または承認）</div>
          <div class="step-line"></div>
          <div class="step"><i>2</i> 解除</div>
        </div>`
            : ""
        }
        <button class="btn primary block" data-act="${cta.act}" ${cta.disabled ? "disabled" : ""}>${escapeHtml(cta.label)}</button>
      </section>
    </div>
  `;
}

function renderConfirm(): string {
  const c = state.confirm;
  if (!c) return "";
  let body = "";
  if (c.kind === "approve") {
    body = `<p>${escapeHtml(c.symbol)} を Router に、必要額だけ承認します（無制限ではありません）。</p>
      <dl class="preview">
        <dt>トークン</dt><dd>${addrChip(c.token)}</dd>
        <dt>spender</dt><dd>${addrChip(getActiveNetwork().router)}</dd>
        <dt>数量</dt><dd class="mono">${c.amount.toString()}</dd>
      </dl>`;
  } else if (c.kind === "add") {
    const p = c.plan;
    body = `<p>次の内容で流動性を追加します。よければ送信してください。</p>
      <div style="display:flex;gap:10px;align-items:center;margin:0 0 12px">${pairIconsHtml(p.pool.token0Info, p.pool.token1Info)}<strong>${escapeHtml(pairLabel(p.pool))}</strong></div>
      <dl class="preview">
        <dt>関数</dt><dd>${p.useEth ? "addLiquidityETH" : "addLiquidity"}</dd>
        <dt>投入</dt><dd>${escapeHtml(formatToken(p.amountA, p.pool.token0Info.decimals, displaySymbol(p.pool.token0Info)))} ／ ${escapeHtml(formatToken(p.amountB, p.pool.token1Info.decimals, displaySymbol(p.pool.token1Info)))}</dd>
        <dt>最低量</dt><dd>${escapeHtml(formatToken(p.amountAMin, p.pool.token0Info.decimals, displaySymbol(p.pool.token0Info)))} ／ ${escapeHtml(formatToken(p.amountBMin, p.pool.token1Info.decimals, displaySymbol(p.pool.token1Info)))}</dd>
        <dt>Router</dt><dd>${addrChip(getActiveNetwork().router)}</dd>
        <dt>deadline</dt><dd>${p.deadline.toString()}（unix）</dd>
      </dl>`;
  } else {
    const p = c.plan;
    body = `<p>次の内容で流動性を解除します。よければ送信してください。</p>
      <div style="display:flex;gap:10px;align-items:center;margin:0 0 12px">${pairIconsHtml(p.pool.token0Info, p.pool.token1Info)}<strong>${escapeHtml(pairLabel(p.pool))}</strong></div>
      <dl class="preview">
        <dt>関数</dt><dd>${p.useEth ? "removeLiquidityETH" : "removeLiquidity"}${p.lpAllowance < p.liquidity ? "（許可が足りなければ permit または approve）" : ""}</dd>
        <dt>LP</dt><dd>${formatUnits(p.liquidity, 18, 8)}</dd>
        <dt>受取見込み</dt><dd>${escapeHtml(formatToken(p.amount0, p.pool.token0Info.decimals, displaySymbol(p.pool.token0Info)))} ／ ${escapeHtml(formatToken(p.amount1, p.pool.token1Info.decimals, displaySymbol(p.pool.token1Info)))}</dd>
        <dt>最低額</dt><dd>${escapeHtml(formatToken(p.amount0Min, p.pool.token0Info.decimals, displaySymbol(p.pool.token0Info)))} ／ ${escapeHtml(formatToken(p.amount1Min, p.pool.token1Info.decimals, displaySymbol(p.pool.token1Info)))}</dd>
        <dt>Router</dt><dd>${addrChip(getActiveNetwork().router)}</dd>
      </dl>`;
  }
  return `<div class="modal-back" data-confirm="1"><div class="modal">
    <h3>送信の確認</h3>
    ${body}
    <div class="modal-actions">
      <button class="btn" data-act="confirm-cancel">キャンセル</button>
      <button class="btn primary" data-act="confirm-ok">送信する</button>
    </div>
  </div></div>`;
}

function renderInfo(): string {
  const net = getActiveNetwork();
  const sym = nativeSymbol(net);
  const rows: { lab: string; sub?: string; addr?: string; extra?: string }[] = [
    { lab: "Factory", addr: net.factory, sub: net.id === "testnet" ? "UniswapV2Factory（テストネット。メインネットとは別アドレス）" : "Don't Panic / UniswapV2Factory" },
    { lab: "Router", addr: net.router, sub: "UniswapV2Router02。承認の spender" },
    { lab: `${sym}（ERC-20 表現）`, addr: net.token42, sub: `ネイティブ ${sym} と同一残高として扱います` },
  ];
  if (net.towelOfficial) rows.push({ lab: "公式 TOWEL", addr: net.towelOfficial, sub: net.id === "testnet" ? "テストネット上に同アドレスの code があります。メインネット公式との同一性は未確認です。" : "WETH9 系ラッパー。ネイティブの代わりにはなりません" });
  if (net.towelOther) rows.push({ lab: "同名の別 TOWEL", addr: net.towelOther, sub: "公式ではありません。混同しないでください" });
  else if (net.id === "testnet") rows.push({ lab: "同名の別 TOWEL", sub: "このネットワークでは未対応（コントラクトがありません）" });
  if (net.locker) rows.push({ lab: "ロッカー congeladorErc20", addr: net.locker, sub: "unverified。ロック中 LP は解除不可" });
  else rows.push({ lab: "ロッカー congeladorErc20", sub: "このネットワークでは未対応（コントラクトがありません）" });
  if (net.usdt) rows.push({ lab: "USDT（TVL 推定の基準）", addr: net.usdt, sub: "このチェーンでは decimals 18" });
  else rows.push({ lab: "USDT（TVL 推定の基準）", sub: "このネットワークでは未対応。TVL は推定しません" });
  const faucet = net.faucet
    ? `<div class="info-row">
          <div>
            <div class="lab">${escapeHtml(net.faucet.label)}</div>
            <div class="sub">${escapeHtml(net.faucet.note)}</div>
          </div>
          <a href="${escapeHtml(net.faucet.url)}" target="_blank" rel="noopener">${escapeHtml(net.faucet.url)}</a>
        </div>`
    : "";
  return `
    <section class="panel">
      <div class="panel-head"><div>
        <h2>このツールについて</h2>
        <p class="hint" style="margin:6px 0 0">非公式です。コントラクトを新たにデプロイせず、既存の Router だけを使います。秘密鍵は扱いません。いまのネットワークは ${escapeHtml(net.chainName)} です。</p>
      </div></div>
      <div class="info-list">
        ${rows
          .map(
            (r) => `<div class="info-row">
          <div><div class="lab">${escapeHtml(r.lab)}</div>${r.sub ? `<div class="sub">${escapeHtml(r.sub)}</div>` : ""}</div>
          ${r.addr ? addrChip(r.addr) : `<span class="muted">未対応</span>`}
        </div>`,
          )
          .join("")}
        <div class="info-row">
          <div><div class="lab">Explorer / チェーン</div><div class="sub">chainId ${net.chainId}</div></div>
          <a href="${net.explorerUrl}" target="_blank" rel="noopener">${escapeHtml(net.explorerUrl)}</a>
        </div>
        ${faucet}
      </div>
      <p class="muted" style="margin-top:16px">${
        net.usdt
          ? "TVL は USDT=1 と USDT / ネイティブ、およびそこから伝播した価格による目安で、公式な評価額ではありません。薄いプールは価格発見に使いません。"
          : "このネットワークには TVL 推定の基準となる USDT が無いため、TVL は表示しません。"
      }</p>
      <p class="muted">ライセンス MIT（Copyright ymaxpeople）。出典と免責は README を参照してください。</p>
    </section>
  `;
}

function renderFooter(): string {
  const tx = state.txHash
    ? `<p class="status ok">トランザクション: <a href="${explorerTx(state.txHash)}" target="_blank" rel="noopener">${shortAddr(state.txHash, 6)}</a></p>`
    : "";
  return `
    <div class="status ${state.error ? "error" : ""}" data-status="1">${escapeHtml(state.error || state.status)}</div>
    ${tx}
    <footer class="foot">
      <span>MIT · Copyright ymaxpeople${getActiveNetwork().id === "testnet" ? " · TESTNET" : ""}</span>
      <button type="button" class="linkish" data-act="goto-info">コントラクトと免責</button>
      ${state.loadedAt ? `<span>最終読込 ${escapeHtml(state.loadedAt)}${state.blockNumber != null ? " · ブロック " + state.blockNumber.toString() : ""}</span>` : ""}
    </footer>
  `;
}

function render() {
  const active = document.activeElement as HTMLInputElement | null;
  const focusId = active && (active.id === "add0" || active.id === "add1" || active.id === "pool-q" || active.id === "inspect-addr" || active.id === "slippage" || active.id === "deadline") ? active.id : "";
  const start = typeof active?.selectionStart === "number" ? active.selectionStart : null;
  const body =
    state.tab === "mine"
      ? renderMine()
      : state.tab === "pools"
        ? renderPools()
        : state.tab === "add"
          ? renderAdd()
          : state.tab === "remove"
            ? renderRemove()
            : renderInfo();
  appRoot().innerHTML = `
    <div class="app" data-app-ready="${state.pools.length ? "1" : "0"}" data-locked-count="${state.locked.length}" data-network="${getActiveNetwork().id}">
      ${renderHeader()}
      ${renderTabs()}
      ${body}
      ${renderFooter()}
      ${renderConfirm()}
    </div>`;
  bind();
  if (focusId) {
    const el = document.getElementById(focusId) as HTMLInputElement | null;
    if (el) {
      el.focus();
      if (start != null && el.setSelectionRange) {
        try {
          el.setSelectionRange(start, start);
        } catch {
          /* type=number など */
        }
      }
    }
  }
}

function bind() {
  for (const tab of appRoot().querySelectorAll<HTMLButtonElement>("[data-tab]")) {
    tab.addEventListener("click", (ev) => {
      ev.stopPropagation();
      state.tab = tab.dataset.tab as Tab;
      render();
    });
  }
  const q = document.getElementById("pool-q") as HTMLInputElement | null;
  q?.addEventListener("input", () => {
    state.poolQuery = q.value;
    render();
  });
  const sort = document.getElementById("pool-sort") as HTMLSelectElement | null;
  sort?.addEventListener("change", () => {
    state.poolSort = sort.value as typeof state.poolSort;
    render();
  });
  const thin = document.getElementById("show-thin") as HTMLInputElement | null;
  thin?.addEventListener("change", () => {
    state.showThin = thin.checked;
    render();
  });
  const addPool = document.getElementById("add-pool") as HTMLSelectElement | null;
  addPool?.addEventListener("change", () => {
    state.addPool = addPool.value;
    state.add0 = "";
    state.add1 = "";
    state.addNeedsApprove = [];
    render();
  });
  const add0 = document.getElementById("add0") as HTMLInputElement | null;
  add0?.addEventListener("input", () => onAddInput(0, add0.value));
  const add1 = document.getElementById("add1") as HTMLInputElement | null;
  add1?.addEventListener("input", () => onAddInput(1, add1.value));
  const slip = document.getElementById("slippage") as HTMLInputElement | null;
  slip?.addEventListener("change", () => {
    state.slippage = slip.value;
  });
  const dead = document.getElementById("deadline") as HTMLInputElement | null;
  dead?.addEventListener("change", () => {
    state.deadlineMin = dead.value;
  });
  const rem = document.getElementById("remove-pool") as HTMLSelectElement | null;
  rem?.addEventListener("change", () => {
    state.removePool = rem.value;
    render();
  });
  const bps = document.getElementById("remove-bps") as HTMLInputElement | null;
  bps?.addEventListener("input", () => {
    state.removeBps = Number(bps.value);
    render();
  });
  const inspect = document.getElementById("inspect-addr") as HTMLInputElement | null;
  inspect?.addEventListener("input", () => {
    state.inspectInput = inspect.value;
  });
  inspect?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      void onInspect();
    }
  });
}

async function onInspect() {
  const raw = (state.inspectInput || (document.getElementById("inspect-addr") as HTMLInputElement | null)?.value || "").trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) {
    setError("アドレスの形式が正しくありません。");
    return;
  }
  await loadAccount(raw as Address, false);
}

function onClick(ev: Event) {
  const t = ev.target as HTMLElement | null;
  if (!t) return;
  const copy = t.closest<HTMLElement>("[data-copy]");
  if (copy?.dataset.copy) {
    ev.preventDefault();
    ev.stopPropagation();
    void copyText(copy.dataset.copy);
    return;
  }
  const pct = t.closest<HTMLElement>("[data-pct]");
  if (pct?.dataset.pct) {
    ev.preventDefault();
    setAddPercent(Number(pct.dataset.pct));
    return;
  }
  const rp = t.closest<HTMLElement>("[data-remove-pct]");
  if (rp?.dataset.removePct) {
    ev.preventDefault();
    const n = Number(rp.dataset.removePct);
    state.removeBps = n >= 100 ? 10000 : n * 100;
    render();
    return;
  }
  const max = t.closest<HTMLElement>("[data-max]");
  if (max?.dataset.max != null) {
    ev.preventDefault();
    setAddPercent(100, Number(max.dataset.max) as 0 | 1);
    return;
  }
  const btn = t.closest<HTMLElement>("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  const pool = btn.dataset.pool;
  if (act === "connect") void onConnect();
  else if (act === "switch") void onSwitchChain();
  else if (act === "set-network") {
    const id = parseNetworkId(btn.dataset.network);
    if (id) void onSelectNetwork(id);
  }
  else if (act === "reload-account") {
    const addr = viewingAddr();
    if (addr) void loadAccount(addr, !!state.address && addr.toLowerCase() === state.address.toLowerCase());
    else void loadPools();
  }
  else if (act === "inspect") void onInspect();
  else if (act === "goto-info") gotoTab("info");
  else if (act === "goto-add") gotoTab("add", pool);
  else if (act === "goto-remove") gotoTab("remove", pool);
  else if (act === "start-add") void startAdd();
  else if (act === "start-remove") void startRemove();
  else if (act === "confirm-cancel") {
    state.confirm = null;
    render();
  } else if (act === "confirm-ok") void confirmOk();
}


function persistNetwork(id: NetworkId) {
  try {
    window.localStorage.setItem(NETWORK_STORAGE_KEY, id);
  } catch {
    /* ignore */
  }
  try {
    const u = new URL(window.location.href);
    u.searchParams.set("network", id);
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
  } catch {
    /* ignore */
  }
}

async function onSelectNetwork(id: NetworkId) {
  if (id === getActiveNetwork().id) return;
  setActiveNetwork(id);
  persistNetwork(id);
  state.client = createReadonlyClient();
  state.pools = [];
  state.tokens = new Map();
  state.walletLps = [];
  state.locked = [];
  state.addPool = "";
  state.removePool = "";
  state.add0 = "";
  state.add1 = "";
  state.addNeedsApprove = [];
  state.confirm = null;
  state.txHash = null;
  state.usdPrices = new Map();
  state.usdPer42 = null;
  state.error = "";
  state.status = "";
  if (state.provider && state.address) {
    try {
      await ensureChain(state.provider);
      state.wallet = walletClientFor(state.provider, state.address);
      state.chainOk = (await currentChainId(state.provider)) === getActiveNetwork().chainId;
    } catch (err) {
      state.chainOk = false;
      state.error = formatErr(err);
    }
  }
  toast(`${getActiveNetwork().chainName} を表示します`, "info");
  await loadPools();
  const addr = viewingAddr();
  if (addr) await loadAccount(addr, !!state.address && addr.toLowerCase() === state.address.toLowerCase());
}

appRoot().addEventListener("click", onClick);
void loadPools().then(() => render());
render();

Object.assign(window, { __lp: { state, loadPools, loadAccount, findPool, getActiveNetwork, setActiveNetwork, onSelectNetwork } });
