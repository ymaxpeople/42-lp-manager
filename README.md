# 42 LP Manager

**公開サイト:** https://ymaxpeople.github.io/42-lp-manager/ （テストネット: https://ymaxpeople.github.io/42-lp-manager/?network=testnet ）

Infinite Drive（通称 42 チェーン、EVM chainId `421018`）上の DEX **Don't Panic Finance** で、流動性（LP）の検出・追加・解除を行う非公式の静的 dApp です。

新規コントラクトはデプロイしません。既存の Factory / Router だけを、接続したウォレットの署名で呼び出します。このサイトは秘密鍵を扱いません。

**公式の Don't Panic ではありません。** 利用は自己責任です。最初は少額で試してください。

## 使い方

公開後の URL（GitHub Pages を有効化した場合）:

`https://ymaxpeople.github.io/42-lp-manager/`

ローカル:

```bash
npm ci
npm test
npm run dev
# 開発サーバーは http://127.0.0.1:5173/42-lp-manager/
```

1. ヘッダーの **メインネット / テストネット** 切替でネットワークを選びます（選択は `localStorage` に保存。URL の `?network=testnet` があればそれを優先します）。MetaMask などの EIP-1193 対応ウォレットで接続すると、選択中のチェーンへ `wallet_switchEthereumChain` / `wallet_addEthereumChain` します。
2. **プール一覧**で Don't Panic のペアを見ます（検索・並び替え、薄いペアの表示切替）。TVL は USDT と 42 のリザーブから算出した目安で、画面上では必ず「※推定」と付けます。
3. **マイ LP** で、接続中（または入力したアドレス）のウォレット保有 LP と、`congeladorErc20` にロック中の LP を分けて表示します。ロック中は解除できません。テストネットにはロッカーと USDT が無いため、ロック表示と USDT 建ての TVL は「未対応」と出します。
4. **流動性を追加**で既存ペアを選び、残高・MAX・25/50/75/100% で数量を入れます。片方を入れるともう片方をリザーブ比で計算します。ボタン文言は接続・承認・追加の状態に応じて変わります。送信前に確認ダイアログが出ます。承認は必要額だけです（無制限 approve はしません）。42 を含むペアは `addLiquidityETH` を使います。
5. **流動性を解除**はウォレット内の LP だけが対象です。割合を指定し、可能なら `permit`、だめなら必要額の approve のあと `removeLiquidity` / `removeLiquidityETH` します。

## コントラクトアドレスと出典

調査時の読み取りはブロック **4689684**（2026-12-01 12:47:29 JST）、RPC `https://evm.infinitedrive.xyz`、explorer https://scan.infinitedrive.xyz 。詳細はリポジトリ外の調査メモ `lp-manager-research/REPORT.md` および本アプリのライブ読み取りテストを参照。

| 役割 | アドレス | 備考 |
|------|----------|------|
| Factory（UniswapV2Factory） | `0x3157C6AcA800D507af95Ab1466adBA3A6F11eE1a` | explorer で verified |
| Router（UniswapV2Router02） | `0xBF07dFE35746894bAe373f63f4Bf2379F9BaFEc0` | verified。`WETH()` は次行 |
| ネイティブ 42 の ERC-20 表現 | `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE` | 名 Improbability / 記号 42。観測上、`eth_getBalance` と同じ残高。UI では二重に数えません |
| 公式 TOWEL ラッパー | `0xD0f48123638BD243C3a0eE49D0D7BEb7404F9DE4` | verified（Towel.sol）。42 LP の片側ではありません |
| 同名の別 TOWEL | `0xE8aCDEB154eb5a5b017a196aF72dd9388efeF18f` | 実装 unverified。公式としては扱いません |
| ロッカー congeladorErc20 | `0x71B138382598fbC4b890d2D20A14f9DEdB1430e0` | EIP-1967 プロキシ、unverified |
| USDT（TVL 推定の基準） | `0xC2684966e5c95B2bc636FB4a1f3Da9Ad23d94753` | このチェーンでは decimals 18。TVL は公式な評価額ではありません |

スワップ手数料は 0.3%（verified な Pair / Library ソース）。init code hash は標準 Uniswap V2 とは異なり、`0xe6eaa289ae86570433ee16c8dbbe5a884879c83a48b016a35672c8d9223d3751` です。プロトコル手数料（`feeTo`）は調査時点で有効でした。

テストネット Factory は調査時に `allPairsLength` が revert することがありました（再確認では 6 を返すこともあります）。アプリはまず `allPairsLength` を試し、失敗したら `allPairs(i)` を先頭から順に呼び、revert するまで列挙するフォールバックを使います。

### テストネット（公式パラメータ + オンチェーン再確認）

読み取りはブロック **4894715** 付近（2026-12-01 18:18 JST 前後）、RPC `https://evm-rpc-testnet.infinitedrive.xyz`、explorer https://testnet-scan.infinitedrive.xyz 。公式ドキュメントのテストネット説明: https://docs.infinitedrive.xyz/en/blockchain/network-parameters/ および `/testnet/`。EVM RPC の正確な URL はドキュメントの testnet-parameters ページには載っていませんが、公式ドメインです。

| 役割 | アドレス | 備考 |
|------|----------|------|
| Factory | `0x8944AaDc2B88E1eE59Fc079d6E70b23c758494dA` | コードあり。`allPairsLength` は環境により revert または 6 を返す。再確認時点で `allPairs(0)`〜`(5)` の 6 ペア |
| Router | `0xFE644AA3e5C9B3901822627A237F5e4C2d012690` | `factory()` / `WETH()` は上表および次行と一致 |
| ネイティブ TEST42 の ERC-20 表現 | `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE` | メインネットと同じアドレス。記号は TEST42 |
| 公式 TOWEL と同アドレス | `0xD0f48123638BD243C3a0eE49D0D7BEb7404F9DE4` | コードは存在するが、公式 TOWEL としての同一性は未確認 |
| 同名の別 TOWEL / USDT / ロッカー | — | メインネットと同じアドレスにはコードなし。UI では未対応 |

チェーン設定:

- chainId: `421018001`（`0x19183991`）
- Cosmos chain ID（参考）: `infinite_421018001-1`
- 名前: Infinite Drive Testnet
- ネイティブ: TestImprobability / `TEST42` / 18 decimals
- RPC: `https://evm-rpc-testnet.infinitedrive.xyz`
- Explorer: https://testnet-scan.infinitedrive.xyz

**コミュニティ faucet（非公式）:** https://testnet-faucet.xenia88.xyz/ — 100 TEST42 / ウォレット / 24 時間、署名のみ。公式ドキュメントには載っていません。コミュニティ運営であり、公式ではありません。利用は自己責任です。公式の公開 faucet は確認できていません。

チェーン設定（メインネット）:

- chainId: `421018`（`0x66c9a`）
- 名前: Infinite Drive
- ネイティブ: Improbability / `42` / 18 decimals
- RPC: `https://evm.infinitedrive.xyz`（ほかフォールバックあり）
- Explorer: https://scan.infinitedrive.xyz

## テスト

```bash
npm test          # 数量計算・TVL 推定・ネットワーク設定の unit test
npm run test:live # メインネットおよびテストネットのライブ RPC 読み取り（送信なし）
npm run test:fork # anvil フォーク上で addLiquidity / removeLiquidity を模擬（実チェーンへは送らない。Foundry の anvil が必要）。
                  # 実チェーンの 0xEeee deposit フックは anvil では再現できないため、フォーク試験は FISH/USDT など ERC-20 ペアで行います。
npm run build
```

## GitHub Pages

Vite の `base` は `/42-lp-manager/` です。公開サイト https://ymaxpeople.github.io/42-lp-manager/ は、現在 **`gh-pages` ブランチ** から配信しています（Settings → Pages のソースは **Deploy from a branch** / `gh-pages` / `/ (root)`）。`main` への push では自動デプロイしません。更新するときは `main` をビルドした成果物を `gh-pages` に載せてください。

トークンに `workflow` スコープが付いたあとは、`docs/pages-workflow.example.yml` を `.github/workflows/pages.yml` に置いて GitHub Actions による Pages デプロイに切り替えられます。その場合は Settings → Pages のソースを **GitHub Actions** にします。

## 免責

- 非公式ツールであり、監査を受けていません。
- ロッカーなど unverified なコントラクトの状態表示は、推定 ABI に基づきます。フィールドの一部（word2 など）の意味は未確認です。
- トークンに同名違い（ZAP が複数、TOWEL が 2 種など）があります。必ずアドレスを確認してください。
- 流動性の少ないペアへの追加は、不利な価格になることがあります。
- 税務・投資助言ではありません。損失の責任は負いません。

## ライセンス

[MIT](./LICENSE) — Copyright (c) 2026 ymaxpeople
