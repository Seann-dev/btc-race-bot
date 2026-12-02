import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SIGNAL_LOOKBACK = 36;
const CONFIRM_LOOKBACK = 12;
const TRAIL_STOP_BPS = 1_800;
const ORDER_SLIPPAGE_BPS = 500;

const closes: bigint[] = [];
let peak: bigint | null = null;
let entered = false;

function add(bar: Bar): void {
  closes.push(BigInt(bar.c));
  if (closes.length > SIGNAL_LOOKBACK + 2) closes.shift();
}

function rising(now: bigint, then: bigint): boolean {
  return now > then;
}

function trailingStop(now: bigint): boolean {
  if (peak === null) return false;
  return now * 10_000n < peak * BigInt(10_000 - TRAIL_STOP_BPS);
}

await runBars({
  onBatch(state: BarsState, batch) {
    const bar = batch.bars[0];
    if (bar === undefined) return [];
    add(bar);
    if (state.warmingUp || closes.length <= SIGNAL_LOOKBACK) return [];

    const close = BigInt(bar.c);
    const held = state.positions.get(bar.symbol);
    if (held !== undefined) {
      if (peak === null || close > peak) peak = close;
      if (!trailingStop(close)) return [];
      peak = null;
      const sell: SellInput = { side: 'sell', symbol: bar.symbol, qty: held.qty, max_slippage_bps: ORDER_SLIPPAGE_BPS };
      return [sell];
    }

    if (entered) return [];
    const slowAgo = closes[0]!;
    const fastAgo = closes[closes.length - 1 - CONFIRM_LOOKBACK]!;
    if (!rising(close, slowAgo) || !rising(close, fastAgo)) return [];
    const amount = state.cash;
    if (amount < BigInt(state.hello.fees.min_notional_quote_units)) return [];
    entered = true;
    peak = close;
    const buy: BuyInput = { side: 'buy', symbol: bar.symbol, notional_quote_units: amount, max_slippage_bps: ORDER_SLIPPAGE_BPS };
    return [buy];
  },
});
