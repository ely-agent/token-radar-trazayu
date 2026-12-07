# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ely-agent/token-radar-trazayu/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ely-agent/token-radar-trazayu/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: every pre-token protocol in a sealed DeFiLlama snapshot, ranked by the value its token would have if the market priced it the way it prices its live peers, with the 50% band that estimate carries, an 80% rank range, the odds its peers give it, and a farm plan for each row with its pro-rata share of a bankroll.

The multiple is a robust size curve (a Huber regression of live market-cap/TVL on log TVL) plus the protocol's category offset above it, shrunk toward zero by peer count: a protocol with more TVL pays less per dollar, and a category with three peers is never priced on three alone.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

The program reads `/input/snapshot.json`, writes `board.json`, `data.js`, the dashboard, the screenshots and `dossier.json` into the output directory. Node 22 or later, standard library only.

## How the value is derived

```
implied  = TVL × multiple × growthMultiplier × maturityMultiplier
multiple = exp( curve(log TVL) + w × Huber(residuals of the category's live tokens) )
curve    = Huber regression of log(mcap/TVL) on log(TVL)
w        = n / (n + K), K = 8
```

- `curve`: the market's own price per dollar of TVL, fitted robustly so an outlier token is pulled in rather than trusted.
- `offset`: the category's robust offset above the curve, shrunk toward zero by peer count; the keyword family when a category is thin; the curve alone as the next resort; the house constant only when the snapshot has no live market. The 50% band, `exp(multiple ± 0.6745 × sqrt(sd² + curveScale²))`, is shown with every row.
- `sd`: the posterior spread of the offset, from the residual spread inside categories and the spread of offsets around zero, both read from the snapshot.
- `growthMultiplier`: the seven-day TVL change, clamped to −60% … +120%, halved.
- `maturityMultiplier`: 0.6 to 1.0 as the protocol ages from zero to three years with no token.

Protocols that already have a token are never ranked: they are the market's own values, shown on their own tab, and they are the only thing that sets the curve and the offsets.

The Model tab reports the leave-one-out evidence for the estimator, recomputed on every run: mean |log| error of the flat market location, the plain category median, the size curve and the curve with its shrunk offset, and the share of held-out tokens the 50% band covers.

## What the board carries

Every watchlist protocol (the floor) plus every pre-token protocol below it that is not a wrapped, staked or bridged product of a token that already trades: 178 rows on this snapshot (40 watchlist + 138 early), each with its band, rank range, peer odds, token odds, its pro-rata allocation and a farm plan. The board's columns are the equation left to right: TVL (7d change below), multiple (curve × category, band sd below), growth (from the 7d change), maturity (from age with no token), implied value with its 50% band, allocation, and the farm plan's position, hold and weekly cost (minutes and gas). A plan's allocation is the row's share of a $10,000 bankroll over every row, `sqrt(implied) × tokenOdds / (1 + sd)` normalised, and the Alloc column shows the share, the dollars and the model value of that share. The detail view adds the plan summary and both ends of the exit: take profit above the band's high, unwind under 70% of today's TVL, below the band's low, or when the points program ends. The hold comes from the protocol's age, the gas from its main chain, the entry and weekly repeat from its category, and every step states its cost and its time.

The Model tab prints the fitted size curve (`intercept + slope × log TVL`), its Huber scale, the two variance components, the market's median multiple with its p25–p75 band, and the calibration table, all read from `data.js` on this snapshot.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
