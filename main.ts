import { runBars, type BarsState, type Bar, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const FAST = 12;
const SLOW = 48;
const ENTRY_BPS = 8;
const EXIT_BPS = 5;
const STOP_BPS = 260;
const TAKE_BPS = 550;
const COOLDOWN = 8;
const SLIPPAGE_BPS = 150;

const closes: bigint[] = [];
let highSinceEntry: bigint | null = null;
let cooldown = 0;

function average(values: bigint[], count: number): bigint | null {
  if (values.length < count) return null;
  let sum = 0n;
  for (let i = values.length - count; i < values.length; i++) sum += values[i]!;
  return sum / BigInt(count);
}

function aboveBy(price: bigint, reference: bigint, bps: number): boolean {
  return price * 10_000n >= reference * BigInt(10_000 + bps);
}

function belowBy(price: bigint, reference: bigint, bps: number): boolean {
  return price * 10_000n <= reference * BigInt(10_000 - bps);
}

function update(bar: Bar): void {
  closes.push(BigInt(bar.c));
  if (closes.length > SLOW + FAST + 4) closes.shift();
}

await runBars({
  onBatch(state: BarsState, batch) {
    const bar = batch.bars[0];
    if (bar === undefined) return [];
    update(bar);
    if (state.warmingUp || closes.length < SLOW + 1) return [];

    const symbol = bar.symbol;
    const close = BigInt(bar.c);
    const fast = average(closes, FAST)!;
    const slow = average(closes, SLOW)!;
    const previousSlow = average(closes.slice(0, -1), SLOW)!;
    const held = state.positions.get(symbol);

    if (held !== undefined) {
      if (highSinceEntry === null || close > highSinceEntry) highSinceEntry = close;
      const costPrice = held.qty === 0n ? close : (held.cost * 100_000_000n) / held.qty;
      const trendLost = belowBy(close, fast, EXIT_BPS) || fast < slow;
      const stop = belowBy(close, costPrice, STOP_BPS) || belowBy(close, highSinceEntry, STOP_BPS);
      const take = aboveBy(close, costPrice, TAKE_BPS) && belowBy(close, fast, EXIT_BPS);
      if (trendLost || stop || take) {
        highSinceEntry = null;
        cooldown = COOLDOWN;
        const order: SellInput = { side: 'sell', symbol, qty: held.qty, max_slippage_bps: SLIPPAGE_BPS };
        return [order];
      }
      return [];
    }

    highSinceEntry = null;
    if (cooldown > 0) {
      cooldown--;
      return [];
    }
    const acceleration = fast > previousSlow && slow >= previousSlow;
    if (!aboveBy(close, fast, ENTRY_BPS) || fast <= slow || !acceleration) return [];
    const amount = state.cash;
    if (amount < BigInt(state.hello.fees.min_notional_quote_units)) return [];
    const order: BuyInput = { side: 'buy', symbol, notional_quote_units: amount, max_slippage_bps: SLIPPAGE_BPS };
    return [order];
  },
});
