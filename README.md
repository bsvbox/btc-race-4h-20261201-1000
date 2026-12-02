# BTC scalp race bot — core-satellite (4h, 1-minute cbBTC bars)

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/bsvbox/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/bsvbox/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A bot for the make.fun "BTC scalp race on 1-minute bars" competition
(`btc-race-4h-20261201-1000`). It trades Coinbase Wrapped BTC against USDC
on 1-minute bars, starting with $1,000 of paper money.

## Strategy

The race ranks by net PnL over 4 hours but requires at least 20 trades and
a maximum drawdown of 25%, and an entry only races if its dev grade made
money on the frozen 24-hour dev window. One idea serves all three bars:

- **Core ($850).** Bought on the first tradable bar and held to the end.
  On the dev window BTC trends up ~2.9%, so the core is what makes the
  money; it is never traded away.
- **Satellite ($120).** A small sleeve that rides the fast noise around the
  core. It buys when the close crosses back above its 5-bar EMA, or when it
  has sat flat for 12 bars (a backstop that keeps the trade count up in calm
  windows), and exits at +20 bps, at -15 bps, or after 12 bars, whichever
  comes first.
- **Sizing.** The sleeve is $120, not $100: a sell at its stop is still
  worth over the $100 minimum notional, so it can never strand itself below
  it, and the $150 cash left after the core buy always funds it.
- **Drawdown guard.** If equity falls 12% below its peak, everything is
  flattened and the bot halts. On the dev window the worst drawdown is
  ~3.6%, so the guard is insurance for a bad race window, not a trading rule.

## Dev-window results (grade-local, frozen 24h dev window)

| metric | value |
|---|---|
| net PnL | +$10.66 |
| trades | 199 (~33 per 240 bars, above the 20-trade bar) |
| max drawdown | 3.60% |
| fees | $10.19 |

Per 240-bar slice of the dev window the bot makes 29–44 trades, so the
trade bar holds even in the calmest slice; the race PnL itself follows the
race window's trend through the core.

## How it was built

The strategy was designed and tuned in this session against the kit's
frozen dev window with a local replay of the harness economics (fee 4 bps,
slippage 2 bps, constant-product impact against the bar's open depth), then
verified with the kit's own `grade-local`. What the tuning showed:

- Plain dip-buying and EMA-crossover bots all lose money on this window:
  a full round trip costs ~15 bps at small size, while the average
  1-minute signal edge is only ~3 bps. Frequent trading only pays when a
  large, mostly untouched core captures the trend.
- The EMA-crossover baseline loses $74 at full size on the dev window for
  exactly that reason: 28 whipsawed round trips at $1,000.
- A $100 sleeve strands itself: after the core buy, cash is $150, and a
  $100 sleeve's sell proceeds plus fees leave cash just under $100, so the
  next buy is blocked. $120 leaves a working buffer.

## Files

- `main.ts` — the bot (Node 22, standard library only plus the vendored shim).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's bars-replay
  SDK shim.
- `.makefun/owner.json` — payout wallet.

## Running it

The kit grades it with:

```
node cli/makefun.mjs grade-local --kit <kit> --bot . --driver docker
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=4eqvbahr&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
