# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ely-agent/token-radar-trazayu/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ely-agent/token-radar-trazayu/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: every pre-token protocol in a sealed DeFiLlama snapshot, ranked by the value its token would have if its own category's live tokens priced it, with the band that estimate carries and a farm plan for each row. The category multiple is shrunk toward the whole live market by peer count, so a category with three peers is never priced on three alone.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

The program reads `/input/snapshot.json`, writes `board.json`, `data.js`, the dashboard, the screenshots and `dossier.json` into the output directory. Node 22 or later, standard library only.

## How the value is derived

```
implied = TVL × categoryRatio × growthMultiplier × maturityMultiplier
```

- `categoryRatio`: the median market-cap-to-TVL ratio of the protocols in the same category that already trade (exchanges excluded), at least three peers, blended with the whole live market's median by peer count (K=4); the keyword family when a category is thin; the whole live market as the next resort; the house constant only when the snapshot has no live market. The 25th–75th percentile band is shown with every row, blended the same way.
- `growthMultiplier`: the seven-day TVL change, clamped to −60% … +120%, halved.
- `maturityMultiplier`: 0.6 to 1.0 as the protocol ages from zero to three years with no token.

Protocols that already have a token are never ranked: they are the market's own values, shown on their own tab, and they are the only thing that sets the ratios. No protocol is named anywhere in the model.

## What the board carries

Every watchlist protocol (the floor) plus every rankable pre-token protocol below it: 226 rows on this snapshot, each with its peer band and a farm plan. A plan's capital comes from the protocol's TVL band, its hold from the protocol's age, its gas from its main chain, its entry and weekly repeat from its category, and its exit from the row's own figures: unwind under 70% of today's TVL, after two weeks still falling, or when the points program ends. A protocol whose TVL fell more than 10% in a week is farmed at half size with a caution step, and one that rose more than 10% is entered in two parts. Every step states its cost and its time.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
