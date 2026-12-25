# Levcal

A Solana swap app with a crypto trading calculator and multi-chain portfolio tracker, built with React + Vite. There is no backend: everything runs in the browser, and history is stored locally (IndexedDB).

## Trade

- **Wallets**: any wallet that supports the Wallet Standard is detected automatically (Phantom, Solflare, Backpack and others). On Android, installed wallet apps connect directly (Mobile Wallet Adapter). On iPhone, the page can be reopened inside a wallet's browser.
- **Best price**: five sources are asked at once and ranked by what you actually receive after network costs: Jupiter (Metis, JupiterZ market makers, DFlow and OKX compete), Jupiter's fee-free router, DFlow, Raydium and deBridge.
- **Checked before signing**: every transaction is simulated first. It's refused if it would spend more than you entered, pay less than the minimum, touch another token, cost more than 0.015 SOL on top, or hand over control of an account. Nothing unverified can be signed. See `src/lib/trade/verify.js`.
- **Fast landing**: transactions go to your RPC, a public RPC and Jito at once and are resent until confirmed; Jupiter's own go through its landing service. A swap is only reported as not executed once it can no longer land.
- **Warnings** for unverified or risky tokens. Swaps that lose 10% or more of their value, or have no market price to compare with, need an extra confirmation.
- Token search by name, symbol or address; candlestick chart; auto or custom slippage; priority fee levels; swap history.

Levcal adds no fee of its own. Limits of running without a server: DFlow is used through its rate-limited developer endpoint, because its production API needs a key and refuses browsers. WalletConnect QR codes aren't supported.

## Calculate

**Spot & Leverage calculators**
- Linked entry / exit / % change fields. The field you are typing in is never rewritten.
- Long/short, leverage slider, round-trip fees, funding, maintenance margin, liquidation and break-even prices, distance-to-liquidation meter
- Interactive P&L-vs-exit-price chart (click or drag to set the exit) and a clickable scenario table
- Compound growth chart: spot compounds the price move, leverage compounds the full trade ROI (fees and funding included)
- DCA ladder (spot): split the buy into orders stepping down from the entry, with size multiplier, average entry, break-even and P&L versus a lump-sum buy
- Live prices: **Live** (`P`) fills the entry price and **Track** (`T`) makes the exit follow the market in real time
- Results in USD and a configurable local currency
- Share links (`C`), save to journal (`J`), and inputs that persist across reloads

## Portfolio

- Multiple wallets on **Solana**, EVM chains (Ethereum, Base, Arbitrum, Optimism, BNB Chain, Polygon) and Bitcoin. The chain is detected from the address, and `.sol` names are resolved.
- Several named portfolios to switch between (`P`), plus an "All" view; wallets can be moved between them
- Wallets sync once when Portfolio or Market is first opened and again only when you press Refresh (`U`). A status line shows progress and what failed: all balances load in parallel, then one shared price round, with transactions alongside. SOL balances can optionally stay live over a WebSocket (Settings)
- Major-asset prices stream from an exchange WebSocket
- Balances are cached in IndexedDB, so the page renders straight away and refreshes in the background
- Value history snapshots with 1D/1W/1M/3M/ALL charts, per wallet or in total
- Allocation donut by asset, chain or wallet; a sortable and searchable holdings table; recent activity
- Wallets can be renamed, reordered or excluded from the total, and any holding can be opened in the calculator

## Market

A live market read from the Fear & Greed index, CoinGecko (majors, total market, sector "niches") and Jupiter (trending Solana tokens with buy/sell flow, organic score and audit flags). Rule-based ideas (sentiment regime, bounce / breakout / overextended majors, sector rotation, clean Solana momentum vs. red-flag hype, and checks on your own portfolio) each explain their reasoning and open the plan in Spot or Leverage, or set a price alert in one click. Heuristics only, not financial advice.

## More calculators

**$1M Dream**: enter a start amount, target, days, number of trades and your edge to get spot and leverage plans with the exact odds of each. Risk profiles or detailed options set the stake per trade, separate tries, maximum bust risk, maximum leverage, fees, funding and volatility. Each plan opens into a recipe, odds of reaching milestones on the way, how much more skill would help, and a simulator. With no edge, no plan beats start ÷ target.

**Tools**: risk-based position sizing (R:R, required leverage), DCA averaging, a trade journal with CSV export, and price alerts (in-app and browser notifications).

**Keyboard**: press `?` to see every shortcut. `1`–`4` open Trade, Portfolio, Market and Calculate, `5`–`8` the tabs inside Calculate, `K` the wallet menu, and `↑`/`↓` step any number input (`Shift` ×10, `Alt` ×0.1). `Enter` moves to the next field and `H` turns on privacy mode. Hint badges can be switched off in Settings (`,`).

## Data sources

| Data | Source |
| --- | --- |
| Swap quotes | Jupiter Swap V2, DFlow, Raydium, deBridge |
| Token search, candles | Jupiter, with GeckoTerminal as chart fallback |
| Solana balances | Your own RPC if set in Settings, otherwise Jupiter holdings (free public RPCs refuse token queries) |
| Solana prices / token info | Jupiter Price V3 + Tokens V2 (keyless by default, optional API key in Settings) |
| Live ticks | Coinbase WebSocket, then OKX, then polling Jupiter/CoinGecko |
| EVM | publicnode JSON-RPC + CoinGecko |
| Bitcoin | mempool.space + CoinGecko |

The fastest Solana updates come from your own RPC (Helius, Triton, QuickNode…): set it under Settings, then Solana.

## Development

```bash
npm install
npm start        # dev server
npm test         # vitest
npm run build    # production build in build/
```
