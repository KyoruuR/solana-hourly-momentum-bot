# Strategy

## Setting

- Final window: 3 whole UTC days of hourly bars (72 bars) recorded after
  entries close, so nothing about the final prices can be fitted in advance.
- Universe: FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF — long only, no
  leverage, max 25% weight per asset, $10,000 paper capital.
- Costs: 10 bps fee + 5 bps modelled slippage per side, plus constant-product
  pool impact (roughly 3-10 bps on a $2,500 trade depending on the pool), so
  a round trip costs about 30-50 bps. Churn is expensive.
- Guardrails: at least 8 trades, max drawdown 25%.
- Prize gate: net PnL must beat the equal-weight buy-and-hold baseline.

## Rules

1. **Half-in start.** On the first tradable bar, buy an equal slice of every
   priced symbol totalling 50% of equity. Starting in cash forfeits the
   first leg of any rally and makes beating buy-and-hold nearly impossible
   in an up window; starting fully invested rides a sell-off at full size.
   Half is the compromise, and it seeds positions the rotation can trim.
2. **Rotation every 12 bars** (first at bar 12). Score each symbol with
   `0.25*ret6 + 0.45*ret12 + 0.30*ret24`. Hold the top 4 symbols whose score
   is positive, equal weight, capped at 25% each. Fewer than 4 positive
   scores means partial exposure; none means all cash. This is the
   downside-avoidance engine: in a broad downtrend the book de-risks instead
   of riding the baseline down, while in an uptrend it stays fully invested
   but concentrated in the strongest names, which is how it can beat the
   equal-weight baseline rather than merely match it.
   - 12h cadence: 6h rotation was tested on the dev window and churned
     through round-trip costs on noise; 24h reacts too slowly for 72 bars.
   - Top 4 at 25% is the most concentrated fully-invested book the weight
     cap allows without leaving cash idle in an uptrend.
3. **Settlement-aware orders.** A rotation that sells defers its buys to the
   next bar, when proceeds are cash. Kept positions are trimmed only when
   more than 3% of equity over target; buys under $25 are skipped.
4. **Hard stop.** Hourly, any position worth 7% or more under its cost is
   sold in full. It never triggered on the dev window; it exists so one
   crashing asset between rotations cannot threaten the drawdown guardrail.
5. **No mid-cycle re-entry.** A version that topped up halfway through each
   cycle when exposure was low was graded on the dev window and lost about
   $195 more than this version by buying dead-cat bounces in a downtrend,
   so it was removed. Re-entry waits for the next rotation.
6. **Wide-open slippage cap.** The fill price is the next open regardless of
   the cap, so a tight cap only risks rejected orders and a missed
   rotation.

## Dev-window check (not a forecast)

On the kit's published dev window (136 hourly bars, a broad sell-off where
the seven assets fell 3-14%), `grade-local` reports net PnL about -$424,
33 trades, max drawdown about 4.2%, guardrails compliant — roughly half the
loss of holding the equal-weight basket through the same window. Parameters
were chosen for the forward-window logic above, not fitted to that window;
the only dev-driven change was removing the mid-cycle top-up.
