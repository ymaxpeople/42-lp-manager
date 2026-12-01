import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const NETWORK = process.env.SHOT_NETWORK === "testnet" ? "testnet" : "mainnet";
const OUT =
  process.env.SHOT_DIR ??
  (NETWORK === "testnet" ? "/workspace/42-lp-manager-shots/v3" : "/workspace/42-lp-manager-shots/v2");
const BASE = "/42-lp-manager/";
const SAMPLE = "0xe1794313faaAeD9C5e038DF778224b3d8EDa96ed";
const INITIAL_CHAIN = NETWORK === "testnet" ? "0x19183991" : "0x66c9a";
const INITIAL_NET_VERSION = NETWORK === "testnet" ? "421018001" : "421018";

function waitPort(port: number, timeoutMs = 20_000) {
  const start = Date.now();
  return new Promise<void>((resolve, reject) => {
    const tryOnce = () => {
      const c = connect({ port, host: "127.0.0.1" }, () => {
        c.end();
        resolve();
      });
      c.on("error", () => {
        if (Date.now() - start > timeoutMs) reject(new Error("preview が起動しません"));
        else setTimeout(tryOnce, 200);
      });
    };
    tryOnce();
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MOCK_WALLET = `(addr, initialChainId, initialNetVersion) => {
  const accounts = [addr];
  const listeners = {};
  let chainId = String(initialChainId || "0x66c9a");
  let netVersion = String(initialNetVersion || "421018");
  window.ethereum = {
    isMetaMask: true,
    isConnected: () => true,
    request: async ({ method, params }) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return accounts;
      if (method === "eth_chainId" || method === "eth_chainId".toLowerCase()) return chainId;
      if (method === "net_version") return netVersion;
      if (method === "wallet_switchEthereumChain") {
        chainId = String(params?.[0]?.chainId || chainId);
        netVersion = String(parseInt(chainId, 16));
        return null;
      }
      if (method === "wallet_addEthereumChain") {
        chainId = String(params?.[0]?.chainId || chainId);
        netVersion = String(parseInt(chainId, 16));
        return null;
      }
      if (
        method === "eth_sendTransaction" ||
        method === "eth_sign" ||
        method === "personal_sign" ||
        method === "eth_signTypedData" ||
        method === "eth_signTypedData_v3" ||
        method === "eth_signTypedData_v4"
      ) {
        const err = new Error("User rejected the request.");
        err.code = 4001;
        throw err;
      }
      const err = new Error("mock wallet: " + method);
      err.code = 4200;
      throw err;
    },
    on: (ev, fn) => {
      (listeners[ev] ||= []).push(fn);
    },
    removeListener: (ev, fn) => {
      listeners[ev] = (listeners[ev] || []).filter((x) => x !== fn);
    },
  };
}`;

async function main() {
  await mkdir(OUT, { recursive: true });
  const preview = spawn("npm", ["run", "preview", "--", "--host", "127.0.0.1", "--port", "4173"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const stop = () => {
    try {
      if (preview.pid) process.kill(-preview.pid, "SIGTERM");
    } catch {
      try {
        preview.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
  };
  process.on("exit", stop);
  await waitPort(4173);
  const origin = `http://127.0.0.1:4173${BASE}`;

  const puppeteer = await import("puppeteer-core");
  const browser = await puppeteer.default.launch({
    executablePath: process.env.CHROME ?? "/usr/bin/google-chrome",
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1800"],
  });

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(new Function("addr", "chainId", "netVersion", `return (${MOCK_WALLET})(addr, chainId, netVersion)`), SAMPLE, INITIAL_CHAIN, INITIAL_NET_VERSION);
  await page.setViewport({ width: 1440, height: 1200, deviceScaleFactor: 1 });
  const startUrl = NETWORK === "testnet" ? `${origin}?network=testnet` : origin;
  await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(
    () =>
      document.querySelector('[data-app-ready="1"]') != null ||
      /件のペアを取得しました/.test(document.body.innerText) ||
      /失敗/.test(document.body.innerText),
    { timeout: 120_000 },
  );
  await sleep(500);

  await page.click('[data-tab="pools"]');
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, "01-pools.png"), fullPage: true });

  await page.click('[data-tab="add"]');
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, "02-add.png"), fullPage: false });

  await page.click('[data-tab="remove"]');
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, "03-remove.png"), fullPage: false });

  if (NETWORK === "testnet") {
    await page.click('[data-tab="mine"]');
    await sleep(400);
    await page.screenshot({ path: path.join(OUT, "04-mine.png"), fullPage: false });
    await page.click('[data-tab="info"]');
    await sleep(400);
    await page.screenshot({ path: path.join(OUT, "05-info.png"), fullPage: true });
    await page.click('[data-tab="pools"]');
    await sleep(300);
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await sleep(400);
    await page.screenshot({ path: path.join(OUT, "06-mobile.png"), fullPage: false });
    await browser.close();
    stop();
    console.log("wrote screenshots to", OUT);
    return;
  }

  // 未接続のまま参照アドレスでロック表示
  await page.click('[data-tab="mine"]');
  await page.waitForSelector("#inspect-addr");
  await page.click("#inspect-addr", { clickCount: 3 });
  await page.type("#inspect-addr", SAMPLE);
  await page.click('[data-act="inspect"]');
  await page.waitForFunction(
    () => {
      const n = document.querySelector("[data-locked-count]")?.getAttribute("data-locked-count");
      return (n && Number(n) > 0) || document.body.innerText.includes("バッチ詳細") || /失敗/.test(document.body.innerText);
    },
    { timeout: 120_000 },
  );
  await sleep(600);
  await page.screenshot({ path: path.join(OUT, "04-locked.png"), fullPage: false });

  // スマホ幅：プール
  await page.click('[data-tab="pools"]');
  await sleep(300);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await sleep(400);
  await page.screenshot({ path: path.join(OUT, "05-mobile.png"), fullPage: false });

  // モック接続（送信はしない）
  await page.setViewport({ width: 1440, height: 1200, deviceScaleFactor: 1 });
  await sleep(200);
  const connectBtn = await page.$('[data-act="connect"]');
  if (connectBtn) {
    await connectBtn.click();
    await page.waitForFunction(
      `(() => {
        const n = document.querySelector("[data-locked-count]")?.getAttribute("data-locked-count");
        return (n && Number(n) > 0) || /失敗/.test(document.body.innerText);
      })()`,
      { timeout: 120_000 },
    );
    await sleep(800);
    await page.click('[data-tab="mine"]');
    await sleep(500);
    const lock = await page.$("[data-locked-panel]");
    if (lock) await page.evaluate(`document.querySelector("[data-locked-panel]")?.scrollIntoView({ block: "start" })`);
    await sleep(200);
    await page.screenshot({ path: path.join(OUT, "06-connected.png"), fullPage: false });

    await page.click('[data-tab="add"]');
    await sleep(400);
    const add0 = await page.$("#add0");
    if (add0) {
      await add0.click({ clickCount: 3 });
      await page.type("#add0", "0.01");
      await sleep(600);
    }
    const clickStart = async () => {
      await page.waitForFunction(
        `(() => {
          const b = document.querySelector('[data-act="start-add"]');
          return Boolean(b) && !b.disabled && !/確認中/.test(b.textContent || "");
        })()`,
        { timeout: 20_000 },
      );
      await page.click('[data-act="start-add"]');
      try {
        await page.waitForSelector("[data-confirm]", { timeout: 15_000 });
      } catch {
        /* 残高不足などで開かない場合は呼び出し側でフォールバック */
      }
    };
    await clickStart();
    let modal = await page.$("[data-confirm]");
    if (!modal) {
      // 42 残高不足などのときは非 42 ペアで確認ダイアログだけ開く（送信しない）
      await page.evaluate(`(() => {
        const lp = window.__lp;
        const non42 = lp.state.pools.find((p) => !p.is42Pair && !p.thin);
        if (non42) {
          lp.state.addPool = non42.address;
          lp.state.add0 = "";
          lp.state.add1 = "";
        }
      })()`);
      await page.click('[data-tab="add"]');
      await sleep(400);
      const a0 = await page.$("#add0");
      if (a0) {
        await a0.click({ clickCount: 3 });
        await page.type("#add0", "0.01");
        await sleep(400);
      }
      await clickStart();
      modal = await page.$("[data-confirm]");
    }
    if (modal) {
      await page.screenshot({ path: path.join(OUT, "07-confirm.png"), fullPage: false });
    } else {
      await writeFile(path.join(OUT, "07-confirm.SKIPPED.txt"), "confirm dialog did not open (no send attempted)\n", "utf8");
      const errText = await page.evaluate(`document.body.innerText.slice(0, 2000)`);
      await writeFile(path.join(OUT, "07-confirm-debug.txt"), String(errText), "utf8");
    }
  } else {
    await writeFile(path.join(OUT, "06-connected.SKIPPED.txt"), "connect button not found\n", "utf8");
  }

  await browser.close();
  const now = new Date();
  const jst = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(now);
  await writeFile(
    path.join(OUT, "README.txt"),
    `Screenshots captured ${jst} JST\nURL ${origin}\nMock wallet ${SAMPLE} (eth_sendTransaction rejected; no chain send)\n`,
    "utf8",
  );
  console.log("saved shots to", OUT);
  stop();
  process.exit(0);
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
