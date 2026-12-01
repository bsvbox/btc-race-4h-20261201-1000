// Core-satellite BTC scalp bot for the 4h race (bars-replay/v1, 1-minute cbBTC bars).
//
// Idea, tuned on the frozen 24h dev window (see README for the numbers):
// - A CORE position ($850 of the $1,000 start) is bought on the first tradable
//   bar and held to the end. On the dev window BTC trends up ~2.9%, so the core
//   is what makes the money; it is never traded away.
// - A SATELLITE sleeve ($120) rides the fast noise around the core. It buys
//   when the close crosses back above its 5-bar EMA, or when it has sat flat
//   for 12 bars (a backstop that keeps the trade count up in calm windows),
//   and it exits at +20 bps, at -15 bps, or after 12 bars, whichever comes
//   first. The sleeve is sized at $120 so a sell at its stop is still worth
//   over the $100 minimum notional (a $100 sleeve could strand itself below
//   it), and so the cash left after the core buy ($150) always funds it.
// - A drawdown guard flattens everything and halts if equity falls 12% below
//   its peak. On the dev window the worst drawdown is ~3.6%, so the guard is
//   insurance for a bad race window, not a trading rule.
//
// Everything is a pure function of the bars and hello.seed (no randomness is
// used at all, no clock, no network, no environment): two runs on the same
// data send the same orders.

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Core buy, in micro-USDC ($850 of the $1,000 start). */
const CORE_NOTIONAL = 850_000_000n;
/** Satellite sleeve, in micro-USDC ($120: above the $100 minimum even at its stop). */
const SAT_NOTIONAL = 120_000_000n;
/** Satellite take-profit and stop-loss, in basis points from its fill price. */
const SAT_TP_BPS = 20;
const SAT_SL_BPS = 15;
/** Satellite exits after this many bars held, whatever the price did. */
const SAT_MAX_HOLD = 12;
/** Backstop: buy the satellite after this many flat bars, whatever the cross did. */
const SAT_BACKSTOP_BARS = 12;
/** Drawdown guard: flatten everything and halt past this peak-to-trough share. */
const GUARD_DD_BPS = 1200;
/** Orders may fill at most this far from the close they were decided on. */
const MAX_SLIPPAGE_BPS = 100;

interface Ema {
  span: number;
  warm: number[];
  value: number | null;
}

function emaStep(e: Ema, close: number): void {
  if (e.value !== null) {
    e.value += (2 / (e.span + 1)) * (close - e.value);
    return;
  }
  e.warm.push(close);
  if (e.warm.length === e.span) {
    e.value = e.warm.reduce((a, x) => a + x, 0) / e.span;
  }
}

const ema5: Ema = { span: 5, warm: [], value: null };
let prevClose: number | null = null;
let prevEma5: number | null = null;
let crossedUp = false;

let coreBought = false;
let coreQty = 0n;
let satIn = false;
let satQty = 0n;
let satEntry = 0;
let satHeld = 0;
let flatBars = 0;
let peakEquity = 0n;
let halted = false;
let orderNo = 0;

function nextId(kind: string): string {
  orderNo += 1;
  return `${kind}${orderNo}`;
}

/** Fold this batch's fills into the ledger. Only fills move state; a rejected order changes nothing. */
function applyFills(state: BarsState, batch: { fills: { client_id: string; status: string; qty: string; price: string }[] }): void {
  for (const f of batch.fills) {
    if (f.status !== 'filled') continue;
    if (f.client_id === 'core') {
      coreBought = true;
      coreQty = BigInt(f.qty);
    } else if (f.client_id.startsWith('satbuy')) {
      satIn = true;
      satQty = BigInt(f.qty);
      satEntry = Number(f.price);
      satHeld = 0;
    } else if (f.client_id.startsWith('satsell')) {
      satIn = false;
      satQty = 0n;
    }
  }
}

await runBars({
  onBatch(state, batch) {
    if (state.equity > peakEquity) peakEquity = state.equity;
    applyFills(state, batch);

    // Indicators run on every bar, warm-up included, so they are seeded by the
    // time trading opens.
    const bar: Bar | undefined = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar !== undefined) {
      const close = Number(bar.c);
      emaStep(ema5, close);
      const emaNow = ema5.value;
      crossedUp = prevClose !== null && prevEma5 !== null && emaNow !== null
        && close > emaNow && prevClose <= prevEma5;
      prevClose = close;
      prevEma5 = emaNow;
    }
    if (halted || state.warmingUp || bar === undefined) return [];
    const close = Number(bar.c);

    // Drawdown guard: flatten everything once, then stay out.
    if (peakEquity > 0n && (peakEquity - state.equity) * 10000n >= peakEquity * BigInt(GUARD_DD_BPS)) {
      halted = true;
      const held = state.positions.get(SYMBOL);
      if (held !== undefined && held.qty > 0n) {
        return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('guard') } satisfies SellInput];
      }
      return [];
    }

    // Core: buy once, on the first tradable bar, and never sell it (except the guard).
    if (!coreBought) {
      const cash = state.cash;
      const spend = cash < CORE_NOTIONAL ? cash : CORE_NOTIONAL;
      if (spend >= 100_000_000n) {
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: 'core' } satisfies BuyInput];
      }
      return [];
    }

    if (!satIn) {
      flatBars += 1;
      const backstop = flatBars >= SAT_BACKSTOP_BARS;
      if ((crossedUp || backstop) && state.cash >= SAT_NOTIONAL) {
        flatBars = 0;
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: SAT_NOTIONAL, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('satbuy') } satisfies BuyInput];
      }
      return [];
    }

    // Satellite held: exit on take-profit, stop-loss, or hold cap.
    flatBars = 0;
    satHeld += 1;
    const chgBps = ((close - satEntry) / satEntry) * 10000;
    if (chgBps >= SAT_TP_BPS || chgBps <= -SAT_SL_BPS || satHeld >= SAT_MAX_HOLD) {
      if (satQty > 0n) {
        return [{ side: 'sell', symbol: SYMBOL, qty: satQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('satsell') } satisfies SellInput];
      }
    }
    return [];
  },
});
