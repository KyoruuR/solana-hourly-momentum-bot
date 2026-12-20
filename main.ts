// Hourly Solana momentum rotation bot (bars-replay/v1, paper money only).
//
// Design for a short forward window (3 days of hourly bars, 7 highly correlated
// Solana assets, long only, 25% max weight per asset, ~15 bps fee+slippage per
// side plus pool impact) where a prize requires beating equal-weight
// buy-and-hold:
//
//   1. Half-in start. With no history on the first tradable bar, buy an equal
//      slice of every priced symbol totalling 50% of equity. This keeps half
//      of buy-and-hold's upside if the window opens with a rally (the gate is
//      beating buy-and-hold, so starting in cash is dangerous in an up move)
//      while halving the damage if it opens with a sell-off, and it seeds
//      positions the rotation can trim instead of paying to enter later.
//   2. Rotation every 12 bars (first at bar 12, once a 12h return exists).
//      Each symbol is scored on a blend of trailing returns,
//      0.25*ret6 + 0.45*ret12 + 0.30*ret24 (ret24 uses what history exists
//      early on). The top 4 symbols with a positive score are held at equal
//      weight, capped at the 25% weight cap; fewer than 4 positive scores
//      means partial exposure and the rest stays in cash, which is how the
//      bot sidesteps a broad downtrend instead of riding it like the
//      baseline. 12h is the cadence because 6h rotation churns through the
//      ~30-50 bps round-trip cost (fee, slippage, pool impact) on noise,
//      while 24h reacts too slowly for a 72-bar window.
//   3. Sells settle before buys: a rebalance that sells anything defers its
//      buys to the next bar, when the proceeds are cash. Kept positions are
//      only trimmed when they drift more than 3% of equity over target, and
//      buys under $25 are skipped, so small drifts never pay fees.
//   4. Between rotations, two guards run hourly. A hard stop exits any
//      position worth 7% or more under its cost, so one asset crashing
//      between rotations cannot drag the book toward the 25% drawdown
//      guardrail; 7% is wide enough that ordinary hourly noise on these
//      assets does not trigger it. There is deliberately no mid-cycle
//      re-entry: an earlier version topped up halfway through each cycle
//      when exposure was low, and on the dev window that bought every
//      dead-cat bounce in a downtrend and cost far more than the reversals
//      it caught, so re-entry waits for the next full rotation.
//   5. Slippage cap is left wide open: the fill price is the next open
//      whatever the cap, so a tight cap only risks a rejected order and a
//      missed rotation; execution certainty matters more here.
//
// Everything is deterministic: fixed parameters, universe-order tie breaks,
// no clock, no randomness, no network.

import { BPS, runBars, type BarsState, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

const START_FRACTION_BPS = 5000n; // 50% of equity into the equal-weight start
const REBALANCE_EVERY = 12;
const TOP_N = 4;
const TRIM_BAND_BPS = 300n; // trim a kept position only past target + 3% of equity
const MIN_BUY_QUOTE = 25_000_000n; // $25: below this a buy is fee-drag dust
const MAX_SLIPPAGE_BPS = 10_000;
const STOP_LOSS_BPS = 700n; // exit a position worth >= 7% under its cost

/** Latest close of every symbol as of each batch (null before its first bar), by relative seq. */
const history = new Map<string, (number | null)[]>();
/** Target weights chosen on a rebalance bar whose sells have not settled yet. */
let pendingTarget: Map<string, bigint> | null = null;
let started = false;

function recordCloses(state: BarsState): void {
  for (const { symbol } of state.hello.symbols) {
    const closes = history.get(symbol) ?? [];
    const close = state.close(symbol);
    closes.push(close === null ? null : Number(close));
    history.set(symbol, closes);
  }
}

/** Trailing return over `bars` closes ending at relative seq `rel`, or null without both ends. */
function trailingReturn(symbol: string, rel: number, bars: number): number | null {
  const closes = history.get(symbol)!;
  const now = closes[rel];
  const then = closes[Math.max(0, rel - bars)];
  if (now === null || now === undefined || then === null || then === undefined || then === 0) return null;
  return now / then - 1;
}

function score(symbol: string, rel: number): number | null {
  const r6 = trailingReturn(symbol, rel, 6);
  const r12 = trailingReturn(symbol, rel, 12);
  const r24 = trailingReturn(symbol, rel, 24);
  if (r6 === null || r12 === null || r24 === null) return null;
  return 0.25 * r6 + 0.45 * r12 + 0.3 * r24;
}

/** Target notional per chosen symbol: equal weight, never past the weight cap. */
function targetWeights(state: BarsState, chosen: string[]): Map<string, bigint> {
  const target = new Map<string, bigint>();
  if (chosen.length === 0) return target;
  const even = state.equity / BigInt(chosen.length);
  const byWeight = (BigInt(state.hello.caps.max_weight_bps) * state.equity) / BPS;
  const slice = even < byWeight ? even : byWeight;
  for (const symbol of chosen) target.set(symbol, slice);
  return target;
}

/** Buys that move held positions up to `target`, spending only cash already settled. */
function buysToward(state: BarsState, target: Map<string, bigint>): BuyInput[] {
  const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
  const orders: BuyInput[] = [];
  let cash = state.cash;
  for (const { symbol } of state.hello.symbols) {
    const want = target.get(symbol);
    if (want === undefined || state.close(symbol) === null) continue;
    const held = state.positions.get(symbol);
    const current = held === undefined ? 0n : state.value(symbol, held.qty);
    let spend = want - current;
    if (spend > cash) spend = cash;
    const room = state.weightRoom(symbol);
    if (spend > room) spend = room;
    if (spend < MIN_BUY_QUOTE || spend < minNotional) continue;
    orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS });
    cash -= spend;
  }
  return orders;
}

function rebalance(state: BarsState, rel: number): OrderInput[] {
  const scored: { symbol: string; value: number }[] = [];
  for (const { symbol } of state.hello.symbols) {
    const value = score(symbol, rel);
    if (value !== null && value > 0 && state.close(symbol) !== null) scored.push({ symbol, value });
  }
  // Stable sort: score ties keep universe order.
  scored.sort((a, b) => b.value - a.value);
  const chosen = scored.slice(0, TOP_N).map((x) => x.symbol);
  const target = targetWeights(state, chosen);

  const sells: SellInput[] = [];
  const trimBand = (TRIM_BAND_BPS * state.equity) / BPS;
  for (const [symbol, held] of state.positions) {
    const want = target.get(symbol);
    if (want === undefined) {
      sells.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      continue;
    }
    const current = state.value(symbol, held.qty);
    if (current > want + trimBand && current > 0n) {
      // Sell the excess fraction of the position, rounded down.
      const excessQty = (held.qty * (current - want)) / current;
      if (excessQty > 0n) sells.push({ side: 'sell', symbol, qty: excessQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
    }
  }
  if (sells.length > 0) {
    pendingTarget = target;
    return sells.slice(0, state.hello.caps.max_orders_per_bar);
  }
  return buysToward(state, target);
}

await runBars({
  onBatch(state) {
    recordCloses(state);
    if (state.warmingUp) return [];
    const rel = state.seq - state.warmupBars;

    if (!started) {
      const priced = state.hello.symbols.map((s) => s.symbol).filter((symbol) => state.close(symbol) !== null);
      if (priced.length === 0) return [];
      started = true;
      const budget = (START_FRACTION_BPS * state.equity) / BPS;
      const slice = budget / BigInt(priced.length);
      const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
      if (slice < minNotional) return [];
      return priced.map((symbol): BuyInput => ({
        side: 'buy',
        symbol,
        notional_quote_units: slice,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      }));
    }

    if (pendingTarget !== null) {
      const target = pendingTarget;
      pendingTarget = null;
      return buysToward(state, target);
    }

    if (rel >= REBALANCE_EVERY && rel % REBALANCE_EVERY === 0) return rebalance(state, rel);

    // Hourly hard stop: a position deep under water exits now, not at the
    // next rotation. Checked only once the first rotation has had a chance
    // to run, so the half-in start is not stopped out on opening noise.
    if (rel >= REBALANCE_EVERY) {
      const stops: SellInput[] = [];
      for (const [symbol, held] of state.positions) {
        const current = state.value(symbol, held.qty);
        if (held.cost > 0n && current * BPS <= held.cost * (BPS - STOP_LOSS_BPS)) {
          stops.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
      if (stops.length > 0) return stops.slice(0, state.hello.caps.max_orders_per_bar);
    }

    return [];
  },
});
