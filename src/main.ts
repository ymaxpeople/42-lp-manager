import "./style.css";
import type { Address, Hash, PublicClient, WalletClient } from "viem";
import {
  CHAIN_ID,
  DEFAULT_DEADLINE_MINUTES,
  DEFAULT_SLIPPAGE_BPS,
  EXPLORER_URL,
  FACTORY_ADDRESS,
  LOCKER_ADDRESS,
  ROUTER_ADDRESS,
  TOKEN_42_ADDRESS,
  TOWEL_ADDRESS,
  TOWEL_OTHER_ADDRESS,
  explorerAddress,
  explorerTx,
  isNative42,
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
  connectWallet,
  currentChainId,
  ensureChain,
  watchWallet,
  type EthereumProvider,
} from "./wallet";

type Tab = "mine" | "pools" | "add" | "remove";

type ConfirmState =
  | { kind: "approve"; token: Address; symbol: string; amount: bigint; next: "add" | "remove" }
  | { kind: "add"; plan: AddPlan }
  | { kind: "remove"; plan: RemovePlan };

const state = {
  tab: "mine" as Tab,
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
  poolSort: "liq42" as "liq42" | "symbol" | "supply" | "index",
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
};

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
}

function setStatus(msg: string) {
  state.status = msg;
  state.error = "";
  render();
}

function formatErr(err: unknown): string {
  if (!err) return "不明なエラー";
  if (typeof err === "string") return err;
  const e = err as { shortMessage?: string; message?: string; details?: string };
  return e.shortMessage || e.message || String(err);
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
    state.status = `${pools.length} 件のペアを取得しました（ブロック ${blockNumber.toString()}）。`;
    if (!state.addPool) {
      const preferred = pools.find((p) => pairLabel(p) === "FISH / 42") ?? pools.find((p) => !p.thin);
      if (preferred) state.addPool = preferred.address;
    }
  } catch (err) {
    state.error = `プールの取得に失敗しました: ${formatErr(err)}`;
    state.status = "";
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
    const block = await client().getBlockNumber();
    const [walletLps, locked, bals] = await Promise.all([
      fetchWalletLps(client(), state.pools, addr, block),
      fetchLockedBatches(client(), state.pools, addr, block),
      fetchBalances(
        client(),
        [
          TOKEN_42_ADDRESS,
          TOWEL_ADDRESS,
          TOWEL_OTHER_ADDRESS,
          ...state.pools.flatMap((p) => [p.token0, p.token1]),
        ],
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
    state.status = `ウォレット LP ${walletLps.length} 件、ロック中バッチ ${lockN} 件（ブロック ${block.toString()}）。`;
  } catch (err) {
    state.error = `アカウント情報の取得に失敗しました: ${formatErr(err)}`;
    state.status = "";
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
    state.chainOk = (await currentChainId(provider)) === CHAIN_ID;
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
          if (state.provider) state.chainOk = (await currentChainId(state.provider)) === CHAIN_ID;
          render();
        })();
      },
    });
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
}

async function prepareAdd(): Promise<AddPlan> {
  if (!state.address) throw new Error("先にウォレットを接続してください。");
  if (!state.chainOk) throw new Error("チェーンを Infinite Drive に切り替えてください。");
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
    nativeBalance: spendable42(state.native, state.erc20.get(TOKEN_42_ADDRESS.toLowerCase())),
    gasPrice,
  });
}

async function prepareRemove(): Promise<RemovePlan> {
  if (!state.address) throw new Error("先にウォレットを接続してください。");
  if (!state.chainOk) throw new Error("チェーンを Infinite Drive に切り替えてください。");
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
      setStatus("流動性を追加しました。");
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
      setStatus("流動性を解除しました。");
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

function renderHeader(): string {
  const connected = state.address
    ? `<div class="addr">${shortAddr(state.address)}</div>
       <div class="pill ${state.chainOk ? "ok" : "bad"}">${state.chainOk ? "Infinite Drive (421018)" : "別チェーン"}</div>`
    : `<div class="muted">未接続</div>`;
  const switchBtn = state.address && !state.chainOk
    ? `<button class="btn" data-act="switch">チェーンを切替</button>`
    : "";
  return `
    <header class="top">
      <div class="brand">
        <h1><span>42</span> LP Manager</h1>
        <p>Don't Panic Finance の流動性を検出・追加・解除する非公式ツール（Infinite Drive）</p>
      </div>
      <div class="wallet-box">
        <div class="row">
          ${connected}
          ${
            state.address
              ? `<button class="btn" data-act="reload-account" ${state.loading ? "disabled" : ""}>更新</button>`
              : `<button class="btn primary" data-act="connect">ウォレットを接続</button>`
          }
        </div>
        ${switchBtn}
      </div>
    </header>
    <div class="notice">
      このサイトは非公式です。コントラクトを新たにデプロイせず、既存の Don't Panic Router だけを使います。
      秘密鍵は扱いません（ウォレットの署名のみ）。テストは少額で行ってください。
      ネイティブ 42 と ERC-20 の 42（<span class="mono">${shortAddr(TOKEN_42_ADDRESS)}</span>）は同一残高として扱い、二重に数えません。
      公式 TOWEL は <span class="mono">${shortAddr(TOWEL_ADDRESS)}</span> です。同名の別トークン
      <span class="mono">${shortAddr(TOWEL_OTHER_ADDRESS)}</span> とは区別します。TOWEL は 42 ペアの片側ではありません。
    </div>
  `;
}

function renderTabs(): string {
  const tabs: [Tab, string][] = [
    ["mine", "マイ LP"],
    ["pools", "プール一覧"],
    ["add", "流動性を追加"],
    ["remove", "流動性を解除"],
  ];
  return `<nav class="tabs">${tabs
    .map(([id, label]) => `<button data-tab="${id}" class="${state.tab === id ? "active" : ""}">${label}</button>`)
    .join("")}</nav>`;
}

function lpRows(items: WalletLp[], locked: boolean): string {
  if (!items.length) return `<p class="empty">${locked ? "ロック中の LP はありません。" : "ウォレット内の LP はありません。"}</p>`;
  return `<div style="overflow:auto"><table>
    <thead><tr>
      <th>ペア</th><th class="num">LP</th><th class="num">シェア</th>
      <th class="num">原資産</th><th>LP アドレス</th>${locked ? "" : "<th></th>"}
    </tr></thead>
    <tbody>
      ${items
        .map((w) => {
          const a0 = formatToken(w.amount0, w.pool.token0Info.decimals, displaySymbol(w.pool.token0Info));
          const a1 = formatToken(w.amount1, w.pool.token1Info.decimals, displaySymbol(w.pool.token1Info));
          return `<tr>
            <td>${escapeHtml(pairLabel(w.pool))}
              ${w.pool.is42Pair ? '<span class="tag gold">42</span>' : ""}
              ${w.pool.involvesOfficialTowel ? '<span class="tag gold">公式TOWEL</span>' : ""}
              ${w.pool.involvesOtherTowel ? '<span class="tag danger">別TOWEL</span>' : ""}
            </td>
            <td class="num">${formatUnits(w.balance, 18, 6)}</td>
            <td class="num">${formatSharePct(w.balance, w.pool.totalSupply)}</td>
            <td class="num">${escapeHtml(a0)}<br>${escapeHtml(a1)}</td>
            <td class="mono"><a href="${explorerAddress(w.pool.address)}" target="_blank" rel="noopener">${shortAddr(w.pool.address)}</a></td>
            ${
              locked
                ? ""
                : `<td><button class="btn" data-act="goto-remove" data-pool="${w.pool.address}">解除</button></td>`
            }
          </tr>`;
        })
        .join("")}
    </tbody>
  </table></div>`;
}

function renderMine(): string {
  const viewing = state.address ?? state.inspect;
  const towelOff = state.erc20.get(TOWEL_ADDRESS.toLowerCase()) ?? 0n;
  const towelOther = state.erc20.get(TOWEL_OTHER_ADDRESS.toLowerCase()) ?? 0n;
  const lockedLps = groupLocked(state.locked);
  return `
    <section class="panel">
      <h2>アドレスを表示 <span class="hint">接続しなくても、任意のアドレスの LP とロックを読めます</span></h2>
      <div class="lookup">
        <input type="text" id="inspect-addr" placeholder="0x…" value="${escapeHtml(state.inspectInput)}" />
        <button class="btn" data-act="inspect">表示</button>
      </div>
      ${
        viewing
          ? `<p class="muted">表示中: <span class="mono">${viewing}</span>
             ／ 42 残高（ネイティブ）: <span class="mono">${formatUnits(state.native, 18, 6)}</span>
             ／ 公式 TOWEL: <span class="mono">${formatUnits(towelOff, 18, 6)}</span>
             ／ 同名別 TOWEL: <span class="mono">${formatUnits(towelOther, 18, 6)}</span></p>`
          : `<p class="muted">ウォレットを接続するか、アドレスを入力してください。</p>`
      }
    </section>
    <section class="panel">
      <h2>ウォレット保有 LP <span class="hint">解除できます</span></h2>
      ${lpRows(state.walletLps, false)}
    </section>
    <section class="panel">
      <h2>ロック中の LP（congeladorErc20）</h2>
      <div class="lock-banner">
        これらはロッカー <span class="mono">${shortAddr(LOCKER_ADDRESS)}</span> に預けられており、
        <strong>unlock 時刻までこの画面から解除（removeLiquidity）はできません</strong>。
        ロッカー自体は explorer で unverified です。word2 / word7 / word8 の意味は未確認のため表示のみです。
      </div>
      ${renderLocked(state.locked, lockedLps)}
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
  if (!batches.length) return `<p class="empty">ロック中のバッチはありません。</p>`;
  const rows = batches
    .map((b) => {
      const label = b.pool ? pairLabel(b.pool) : shortAddr(b.token);
      const under = b.pool
        ? `${formatToken(b.amount0, b.pool.token0Info.decimals, displaySymbol(b.pool.token0Info))} / ${formatToken(b.amount1, b.pool.token1Info.decimals, displaySymbol(b.pool.token1Info))}`
        : "（未知の LP）";
      return `<tr>
        <td class="mono">${b.id.toString()}</td>
        <td>${escapeHtml(label)} ${b.unlocked ? '<span class="tag warn">unlock 済み（未引出の可能性）</span>' : '<span class="tag danger">解除不可</span>'}</td>
        <td class="num">${formatUnits(b.amount, 18, 6)}</td>
        <td class="num">${escapeHtml(under)}</td>
        <td>${formatJst(Number(b.start))}</td>
        <td>${formatJst(Number(b.end))}</td>
        <td>${(Number(b.duration) / 86400).toFixed(0)} 日</td>
      </tr>`;
    })
    .join("");
  return `
    <p class="muted">合計 ${batches.length} バッチ。種別ごとの合計:</p>
    ${lpRows(grouped, true)}
    <h3 style="margin-top:16px;font-size:0.95rem">バッチ詳細</h3>
    <div style="overflow:auto"><table>
      <thead><tr>
        <th>ID</th><th>ペア</th><th class="num">LP</th><th class="num">原資産換算</th>
        <th>開始</th><th>unlock（JST）</th><th>期間</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  `;
}

function renderPools(): string {
  const list = filteredPools();
  const towelOfficial = state.pools.filter((p) => p.involvesOfficialTowel);
  const towelOther = state.pools.filter((p) => p.involvesOtherTowel);
  const rows = list
    .map((p) => {
      const cls = [
        p.thin ? "thin" : "",
        p.involvesOfficialTowel ? "towel-official" : "",
        p.involvesOtherTowel ? "towel-other" : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `<tr class="${cls}">
        <td>${p.index}</td>
        <td>${escapeHtml(pairLabel(p))}
          ${p.is42Pair ? '<span class="tag gold">42</span>' : ""}
          ${p.thin ? '<span class="tag warn">薄い</span>' : ""}
          ${p.involvesOfficialTowel ? '<span class="tag gold">公式TOWEL</span>' : ""}
          ${p.involvesOtherTowel ? '<span class="tag danger">別TOWEL</span>' : ""}
        </td>
        <td class="num">${formatToken(p.reserve0, p.token0Info.decimals, displaySymbol(p.token0Info), 5)}</td>
        <td class="num">${formatToken(p.reserve1, p.token1Info.decimals, displaySymbol(p.token1Info), 5)}</td>
        <td class="num">${formatUnits(p.totalSupply, 18, 5)}</td>
        <td class="mono"><a href="${explorerAddress(p.address)}" target="_blank" rel="noopener">${shortAddr(p.address)}</a></td>
        <td><button class="btn" data-act="goto-add" data-pool="${p.address}">追加</button></td>
      </tr>`;
    })
    .join("");
  return `
    <section class="panel">
      <h2>TOWEL ペア <span class="hint">公式 ${shortAddr(TOWEL_ADDRESS)} ／ 同名別 ${shortAddr(TOWEL_OTHER_ADDRESS)}</span></h2>
      <p>公式 TOWEL を含むペア: <strong>${towelOfficial.length} 件</strong>${
        towelOfficial.length ? "（" + towelOfficial.map((p) => pairLabel(p)).join(", ") + "）" : "（現状 0 件。検出できるようにしてあります）"
      }</p>
      <p>同名別 TOWEL を含むペア: <strong>${towelOther.length} 件</strong>${
        towelOther.length ? "（" + towelOther.map((p) => pairLabel(p)).join(", ") + "）" : "（現状 0 件）"
      }</p>
    </section>
    <section class="panel">
      <h2>Don't Panic の全ペア <span class="hint">${state.pools.length} 件中 ${list.length} 件を表示${
        state.blockNumber ? ` ／ ブロック ${state.blockNumber.toString()}` : ""
      }</span></h2>
      <div class="toolbar">
        <input type="search" id="pool-q" placeholder="シンボルやアドレスで検索" value="${escapeHtml(state.poolQuery)}" />
        <select id="pool-sort">
          <option value="liq42" ${state.poolSort === "liq42" ? "selected" : ""}>流動性（42 優先）</option>
          <option value="symbol" ${state.poolSort === "symbol" ? "selected" : ""}>名前</option>
          <option value="supply" ${state.poolSort === "supply" ? "selected" : ""}>LP 供給</option>
          <option value="index" ${state.poolSort === "index" ? "selected" : ""}>作成順</option>
        </select>
        <label class="muted"><input type="checkbox" id="show-thin" ${state.showThin ? "checked" : ""} /> 薄いペアも表示</label>
        <button class="btn" data-act="reload-pools" ${state.loading ? "disabled" : ""}>再読込</button>
      </div>
      <div style="overflow:auto"><table>
        <thead><tr>
          <th>#</th><th>ペア</th><th class="num">reserve0</th><th class="num">reserve1</th>
          <th class="num">LP 供給</th><th>アドレス</th><th></th>
        </tr></thead>
        <tbody>${rows || `<tr><td colspan="7" class="empty">該当するペアがありません。</td></tr>`}</tbody>
      </table></div>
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

function renderAdd(): string {
  const pool = selectedAddPool();
  let preview = "<p class=\"muted\">ペアを選び、片方の数量を入力すると、もう片方をリザーブ比で計算します。</p>";
  if (pool) {
    const b0 = state.address ? formatToken(tokenBalance(pool.token0), pool.token0Info.decimals, displaySymbol(pool.token0Info)) : "—";
    const b1 = state.address ? formatToken(tokenBalance(pool.token1), pool.token1Info.decimals, displaySymbol(pool.token1Info)) : "—";
    preview = `
      <div class="preview">
        <dt>経路</dt><dd>${pool.is42Pair ? "addLiquidityETH（ネイティブ 42）" : "addLiquidity"}</dd>
        <dt>リザーブ</dt><dd>${escapeHtml(formatToken(pool.reserve0, pool.token0Info.decimals, displaySymbol(pool.token0Info)))} ／ ${escapeHtml(formatToken(pool.reserve1, pool.token1Info.decimals, displaySymbol(pool.token1Info)))}</dd>
        <dt>あなたの残高</dt><dd>${escapeHtml(b0)} ／ ${escapeHtml(b1)}</dd>
        ${pool.thin ? "<p class=\"status error\">このペアの流動性は非常に小さいです。初回に近い追加は価格を自分で決めることになり、資金を失う可能性があります。</p>" : ""}
        ${pool.involvesOfficialTowel ? "<p>公式 TOWEL を含むペアです。42 の代わりにはなりません。</p>" : ""}
        ${pool.involvesOtherTowel ? "<p class=\"status error\">同名の別 TOWEL を含むペアです。公式ラッパーではありません。</p>" : ""}
      </div>`;
  }
  return `
    <section class="panel">
      <h2>流動性を追加</h2>
      <div class="form-grid">
        <div class="field" style="grid-column:1/-1">
          <label>ペア（既存の Factory ペアのみ。新規作成はしません）</label>
          <select id="add-pool">${poolOptions(state.addPool)}</select>
        </div>
        <div class="field">
          <label>${pool ? displaySymbol(pool.token0Info) : "トークン A"}</label>
          <input type="text" id="add0" inputmode="decimal" value="${escapeHtml(state.add0)}" placeholder="0.0" />
        </div>
        <div class="field">
          <label>${pool ? displaySymbol(pool.token1Info) : "トークン B"}</label>
          <input type="text" id="add1" inputmode="decimal" value="${escapeHtml(state.add1)}" placeholder="0.0" />
        </div>
        <div class="field">
          <label>スリッページ（%）既定 0.5</label>
          <input type="text" id="slippage" value="${escapeHtml(state.slippage)}" />
        </div>
        <div class="field">
          <label>期限（分）既定 20</label>
          <input type="number" id="deadline" min="1" max="1440" value="${escapeHtml(state.deadlineMin)}" />
        </div>
      </div>
      ${preview}
      <p class="muted">承認は必要額だけです。無制限 approve は使いません。42 ペアではガス分（下限 0.02 42、またはガス見積）を残します。</p>
      <button class="btn primary" data-act="start-add" ${state.loading ? "disabled" : ""}>確認して追加</button>
    </section>
  `;
}

function renderRemove(): string {
  if (!state.walletLps.length) {
    return `<section class="panel"><h2>流動性を解除</h2><p class="empty">解除できるウォレット内 LP がありません。ロック中の分は「マイ LP」を見てください。</p></section>`;
  }
  if (!state.removePool && state.walletLps[0]) state.removePool = state.walletLps[0].pool.address;
  const held = selectedRemoveLp();
  let preview = "";
  if (held) {
    const liq = lpAmountFromBps(held.balance, BigInt(state.removeBps));
    const a0 = (held.amount0 * liq) / (held.balance === 0n ? 1n : held.balance);
    const a1 = (held.amount1 * liq) / (held.balance === 0n ? 1n : held.balance);
    preview = `<div class="preview">
      <dt>解除する LP</dt><dd>${formatUnits(liq, 18, 8)} / 保有 ${formatUnits(held.balance, 18, 8)}</dd>
      <dt>受取見込み</dt><dd>${escapeHtml(formatToken(a0, held.pool.token0Info.decimals, displaySymbol(held.pool.token0Info)))} ／ ${escapeHtml(formatToken(a1, held.pool.token1Info.decimals, displaySymbol(held.pool.token1Info)))}</dd>
      <dt>経路</dt><dd>${held.pool.is42Pair ? "removeLiquidityETH（可能なら permit）" : "removeLiquidity（可能なら permit）"}</dd>
    </div>`;
  }
  return `
    <section class="panel">
      <h2>流動性を解除</h2>
      <div class="form-grid">
        <div class="field" style="grid-column:1/-1">
          <label>ウォレット内の LP（ロック中は選べません）</label>
          <select id="remove-pool">${poolOptions(state.removePool, true)}</select>
        </div>
        <div class="field" style="grid-column:1/-1">
          <label>割合: ${(state.removeBps / 100).toFixed(0)}%</label>
          <input class="range" type="range" id="remove-bps" min="1" max="10000" value="${state.removeBps}" />
        </div>
        <div class="field">
          <label>スリッページ（%）</label>
          <input type="text" id="slippage" value="${escapeHtml(state.slippage)}" />
        </div>
        <div class="field">
          <label>期限（分）</label>
          <input type="number" id="deadline" min="1" max="1440" value="${escapeHtml(state.deadlineMin)}" />
        </div>
      </div>
      ${preview}
      <button class="btn primary" data-act="start-remove" ${state.loading ? "disabled" : ""}>確認して解除</button>
    </section>
  `;
}

function renderConfirm(): string {
  const c = state.confirm;
  if (!c) return "";
  let body = "";
  if (c.kind === "approve") {
    body = `<p>${escapeHtml(c.symbol)} を Router に、必要額だけ承認します（無制限ではありません）。</p>
      <p class="mono">トークン: ${c.token}<br>spender: ${ROUTER_ADDRESS}<br>数量: ${c.amount.toString()}</p>`;
  } else if (c.kind === "add") {
    const p = c.plan;
    body = `<p>次の内容で流動性を追加します。よければ送信してください。</p>
      <dl class="preview">
        <dt>ペア</dt><dd>${escapeHtml(pairLabel(p.pool))}</dd>
        <dt>関数</dt><dd>${p.useEth ? "addLiquidityETH" : "addLiquidity"}</dd>
        <dt>投入</dt><dd>${escapeHtml(formatToken(p.amountA, p.pool.token0Info.decimals, displaySymbol(p.pool.token0Info)))} ／ ${escapeHtml(formatToken(p.amountB, p.pool.token1Info.decimals, displaySymbol(p.pool.token1Info)))}</dd>
        <dt>最低量</dt><dd>${escapeHtml(formatToken(p.amountAMin, p.pool.token0Info.decimals, displaySymbol(p.pool.token0Info)))} ／ ${escapeHtml(formatToken(p.amountBMin, p.pool.token1Info.decimals, displaySymbol(p.pool.token1Info)))}</dd>
        <dt>Router</dt><dd class="mono">${ROUTER_ADDRESS}</dd>
        <dt>deadline</dt><dd>${p.deadline.toString()}（unix）</dd>
      </dl>`;
  } else {
    const p = c.plan;
    body = `<p>次の内容で流動性を解除します。よければ送信してください。</p>
      <dl class="preview">
        <dt>ペア</dt><dd>${escapeHtml(pairLabel(p.pool))}</dd>
        <dt>関数</dt><dd>${p.useEth ? "removeLiquidityETH" : "removeLiquidity"}${p.lpAllowance < p.liquidity ? "（許可が足りなければ permit または approve）" : ""}</dd>
        <dt>LP</dt><dd>${formatUnits(p.liquidity, 18, 8)}</dd>
        <dt>受取見込み</dt><dd>${escapeHtml(formatToken(p.amount0, p.pool.token0Info.decimals, displaySymbol(p.pool.token0Info)))} ／ ${escapeHtml(formatToken(p.amount1, p.pool.token1Info.decimals, displaySymbol(p.pool.token1Info)))}</dd>
        <dt>最低額</dt><dd>${escapeHtml(formatToken(p.amount0Min, p.pool.token0Info.decimals, displaySymbol(p.pool.token0Info)))} ／ ${escapeHtml(formatToken(p.amount1Min, p.pool.token1Info.decimals, displaySymbol(p.pool.token1Info)))}</dd>
        <dt>Router</dt><dd class="mono">${ROUTER_ADDRESS}</dd>
      </dl>`;
  }
  return `<div class="modal-back"><div class="modal">
    <h3>送信の確認</h3>
    ${body}
    <div class="modal-actions">
      <button class="btn" data-act="confirm-cancel">キャンセル</button>
      <button class="btn primary" data-act="confirm-ok">送信する</button>
    </div>
  </div></div>`;
}

function renderFooter(): string {
  const tx = state.txHash
    ? `<p class="status ok">トランザクション: <a href="${explorerTx(state.txHash)}" target="_blank" rel="noopener">${state.txHash}</a></p>`
    : "";
  return `
    <div class="status ${state.error ? "error" : ""}">${escapeHtml(state.error || state.status)}</div>
    ${tx}
    <footer class="foot">
      <p>Factory <code>${FACTORY_ADDRESS}</code> ／ Router <code>${ROUTER_ADDRESS}</code> ／ 42 ERC-20 <code>${TOKEN_42_ADDRESS}</code></p>
      <p>公式 TOWEL <code>${TOWEL_ADDRESS}</code> ／ 同名別 TOWEL <code>${TOWEL_OTHER_ADDRESS}</code> ／ ロッカー <code>${LOCKER_ADDRESS}</code></p>
      <p>RPC ${EXPLORER_URL.replace("scan", "evm")} ／ Explorer <a href="${EXPLORER_URL}" target="_blank" rel="noopener">${EXPLORER_URL}</a>
         ／ ライセンス MIT（Copyright ymaxpeople）／ 出典と免責は README を参照。${state.loadedAt ? " 最終読込: " + state.loadedAt : ""}</p>
    </footer>
  `;
}

function render() {
  const tab =
    state.tab === "mine" ? renderMine() : state.tab === "pools" ? renderPools() : state.tab === "add" ? renderAdd() : renderRemove();
  appRoot().innerHTML = `<div class="app">${renderHeader()}${renderTabs()}${tab}${renderFooter()}${renderConfirm()}</div>`;
  bind();
}

function bind() {
  appRoot().querySelectorAll("[data-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      state.tab = (el as HTMLElement).dataset.tab as Tab;
      render();
    });
  });
  const act = (name: string, fn: (el: HTMLElement) => void) => {
    appRoot().querySelectorAll(`[data-act="${name}"]`).forEach((el) => el.addEventListener("click", () => fn(el as HTMLElement)));
  };
  act("connect", () => void onConnect());
  act("switch", () => void onSwitchChain());
  act("reload-pools", () => void loadPools());
  act("reload-account", () => {
    const a = state.address ?? state.inspect;
    if (a) void loadAccount(a, !!state.address);
  });
  act("inspect", () => {
    const v = (document.getElementById("inspect-addr") as HTMLInputElement | null)?.value.trim() ?? "";
    state.inspectInput = v;
    if (!/^0x[a-fA-F0-9]{40}$/.test(v)) {
      setError("アドレスは 0x から始まる 40 桁の十六進です。");
      return;
    }
    void loadAccount(v as Address, false);
  });
  act("goto-add", (el) => {
    state.addPool = el.dataset.pool ?? "";
    state.tab = "add";
    render();
  });
  act("goto-remove", (el) => {
    state.removePool = el.dataset.pool ?? "";
    state.tab = "remove";
    render();
  });
  act("start-add", () => void startAdd());
  act("start-remove", () => void startRemove());
  act("confirm-cancel", () => {
    state.confirm = null;
    render();
  });
  act("confirm-ok", () => void confirmOk());

  const q = document.getElementById("pool-q") as HTMLInputElement | null;
  q?.addEventListener("input", () => {
    state.poolQuery = q.value;
  });
  q?.addEventListener("change", () => {
    state.poolQuery = q.value;
    render();
  });
  q?.addEventListener("keydown", (ev) => {
    if ((ev as KeyboardEvent).key === "Enter") {
      state.poolQuery = q.value;
      render();
    }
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
    render();
  });
  const add0 = document.getElementById("add0") as HTMLInputElement | null;
  add0?.addEventListener("change", () => onAddInput(0, add0.value));
  add0?.addEventListener("blur", () => onAddInput(0, add0.value));
  const add1 = document.getElementById("add1") as HTMLInputElement | null;
  add1?.addEventListener("change", () => onAddInput(1, add1.value));
  add1?.addEventListener("blur", () => onAddInput(1, add1.value));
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
}

void loadPools().then(() => render());
render();

// デバッグ／テスト用に公開（秘密鍵は持たない）
Object.assign(window, { __lp: { state, loadPools, loadAccount, findPool } });
