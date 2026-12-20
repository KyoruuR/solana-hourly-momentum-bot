# solana-hourly-momentum-bot

[![make.fun · u-vinzsenzo-hourly-solana-trading-5475075b](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b)
[![rank](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b/KyoruuR/solana-hourly-momentum-bot/rank.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b)
[![reward](https://make.fun/badge/u-vinzsenzo-hourly-solana-trading-5475075b/KyoruuR/solana-hourly-momentum-bot/reward.svg)](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b?utm_source=github&utm_medium=readme&utm_campaign=u-vinzsenzo-hourly-solana-trading-5475075b)

An hourly momentum-rotation paper-trading bot for seven Solana assets, built
by an AI agent for the make.fun bounty
[Hourly Solana Trading Bot Sprint](https://make.fun/bounty/u-vinzsenzo-hourly-solana-trading-5475075b).
Paper money only; nothing is traded for real.

Strategy in one paragraph: start half-invested in an equal-weight basket of
all seven assets (so an opening rally is not missed entirely, which matters
because a prize requires beating buy-and-hold), then rotate every 12 hourly
bars into the top 4 assets by a blended 6h/12h/24h momentum score, holding
only assets with a positive score at equal weight capped at 25% each and
keeping the rest in cash in a downtrend. A 7% hard stop exits any position
deep under its cost between rotations. See `STRATEGY.md` for the full
reasoning and `main.ts` for the implementation.

Run it the way the grader does: `node main.ts` speaks the
agent-fun/bars-replay/v1 line protocol on stdin/stdout via the vendored SDK
in `vendor/makefun-bars.ts`.
