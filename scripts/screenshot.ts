import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = process.env.SHOT_DIR ?? "/workspace/42-lp-manager-shots";
const BASE = "/42-lp-manager/";
const SAMPLE = "0xe1794313faaAeD9C5e038DF778224b3d8EDa96ed";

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

async function main() {
  await mkdir(OUT, { recursive: true });
  const preview = spawn("npm", ["run", "preview", "--", "--host", "127.0.0.1", "--port", "4173"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stop = () => {
    try {
      preview.kill("SIGTERM");
    } catch {
      /* ignore */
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
  await page.setViewport({ width: 1440, height: 1800, deviceScaleFactor: 1 });
  await page.goto(origin, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(
    () => /件のペアを取得しました/.test(document.body.innerText) || /失敗/.test(document.body.innerText),
    { timeout: 120_000 },
  );
  await new Promise((r) => setTimeout(r, 400));

  await page.click('[data-tab="pools"]');
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: path.join(OUT, "02-pools.png"), fullPage: true });

  await page.click('[data-tab="mine"]');
  await page.waitForSelector("#inspect-addr");
  await page.click("#inspect-addr", { clickCount: 3 });
  await page.type("#inspect-addr", SAMPLE);
  await page.click('[data-act="inspect"]');
  await page.waitForFunction(
    () => document.body.innerText.includes("バッチ詳細") || document.body.innerText.includes("失敗"),
    { timeout: 120_000 },
  );
  await new Promise((r) => setTimeout(r, 600));
  await page.screenshot({ path: path.join(OUT, "03-wallet-locked.png"), fullPage: true });

  await page.click('[data-tab="add"]');
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: path.join(OUT, "04-add.png"), fullPage: true });

  await page.click('[data-tab="remove"]');
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: path.join(OUT, "05-remove.png"), fullPage: true });

  await browser.close();
  await writeFile(
    path.join(OUT, "README.txt"),
    `Screenshots captured ${new Date().toISOString()}\nURL ${origin}\n`,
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
