# Leverage Calculator

A crypto trading calculator and multi-chain portfolio tracker built with React + Vite. Everything runs in the browser, and wallets, balances and history are stored locally (IndexedDB).

## Features

**Spot & Leverage calculators**
- Linked entry / exit / % change fields. The field you are typing in is never rewritten.
- Long/short, leverage slider, round-trip fees, funding, maintenance margin, liquidation and break-even prices, distance-to-liquidation meter
- Interactive P&L-vs-exit-price chart (click or drag to set the exit) and a clickable scenario table
- Compound growth chart: spot compounds the price move, leverage compounds the full trade ROI (fees and funding included)
- DCA ladder (spot): split the buy into orders stepping down from the entry, with size multiplier, average entry, break-even and P&L versus a lump-sum buy
- Live prices: **Live** (`P`) fills the entry price and **Track** (`T`) makes the exit follow the market in real time
- Results in USD and a configurable local currency
- Share links (`C`), save to journal (`J`), and inputs that persist across reloads

**Portfolio**
- Multiple wallets on **Solana**, EVM chains (Ethereum, Base, Arbitrum, Optimism, BNB Chain, Polygon) and Bitcoin. The chain is detected from the address, and `.sol` names are resolved.
- Solana balances update live over the RPC WebSocket (`accountSubscribe` + `logsSubscribe`), and major-asset prices stream from an exchange WebSocket
- Balances are cached in IndexedDB, so the page renders straight away and refreshes in the background
- Value history snapshots with 1D/1W/1M/3M/ALL charts, per wallet or in total
- Allocation donut by asset, chain or wallet; a sortable and searchable holdings table; recent activity
- Wallets can be renamed, reordered or excluded from the total, and any holding can be opened in the calculator

**Ideas**: live market read from the Fear & Greed index, CoinGecko (majors, total market, sector "niches") and Jupiter (trending Solana tokens with buy/sell flow, organic score and audit flags). Rule-based ideas (sentiment regime, bounce / breakout / overextended majors, sector rotation, clean Solana momentum vs. red-flag hype, and checks on your own portfolio) each explain their reasoning and open the plan in Spot or Leverage, or set a price alert in one click. Heuristics only, not financial advice.

**$1M Dream**: enter a start amount, target, days and number of trades to see what it takes (return per trade and per day) and concrete spot and leverage plans: take-profit, stop, winning trades needed, and the exact odds of reaching the target within your trade budget. Odds account for your skill edge, fees, liquidation, and whether each trade's move is realistic for its time window given volatility. With no edge, no plan beats start ÷ target.

**Tools**: risk-based position sizing (R:R, required leverage), DCA averaging, a trade journal with CSV export, and price alerts (in-app and browser notifications).

**Keyboard**: press `?` to see every shortcut. `1`–`6` switch tabs, and `↑`/`↓` step any number input (`Shift` ×10, `Alt` ×0.1). `Enter` moves to the next field and `H` turns on privacy mode. Hint badges can be switched off in Settings (`,`).

## Data sources

| Data | Source |
| --- | --- |
| Solana balances | Your RPC (default: publicnode). Falls back to Jupiter holdings when the RPC blocks token queries |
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
